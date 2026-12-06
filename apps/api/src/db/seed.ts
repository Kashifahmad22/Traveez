/**
 * Idempotent bootstrap seed (BE-002).
 *
 *   SEED_ORG_LEGAL_NAME, SEED_ORG_TRADE_NAME, SEED_OWNER_EMAIL, SEED_OWNER_NAME  (required)
 *   SEED_BUSINESS_STRUCTURE (default SOLE_PROPRIETORSHIP), APP_ORIGIN, DATABASE_URL
 *   pnpm --filter @ghar/api build && pnpm --filter @ghar/api db:seed [-- --reissue-owner-invite]
 *
 * NO PASSWORD is ever created or printed. The owner is created INVITED and receives a single-use
 * activation link (valid 72 h; only its hash is stored). Re-running creates nothing that already
 * exists and never edits departments or templates the admin may have changed.
 */
import { z } from "zod";
import { permissionGrantSchema, sensitivePermissionSchema } from "@ghar/contracts";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  type PermissionAction,
  type PermissionModule,
  type Prisma,
  PrismaClient,
  type RecordScope,
  type SensitivePermission as DbSensitive,
} from "../generated/prisma/client";
import { generateToken, hashToken } from "../security/tokens";
import { DEFAULT_DEPARTMENTS, DEFAULT_TAX_RULES, DEFAULT_TEMPLATES } from "./seed-data";

const seedEnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  APP_ORIGIN: z.url(),
  SEED_ORG_LEGAL_NAME: z.string().trim().min(1),
  SEED_ORG_TRADE_NAME: z.string().trim().min(1),
  SEED_OWNER_EMAIL: z.email().transform((e) => e.toLowerCase()),
  SEED_OWNER_NAME: z.string().trim().min(1),
  SEED_BUSINESS_STRUCTURE: z
    .enum(["SOLE_PROPRIETORSHIP", "PARTNERSHIP", "LLP", "PRIVATE_LIMITED", "OTHER"])
    .default("SOLE_PROPRIETORSHIP"),
});
export type SeedEnv = z.infer<typeof seedEnvSchema>;

const ACTIVATION_TTL_MS = 72 * 3600_000;

export interface SeedResult {
  organizationId: string;
  ownerUserId: string;
  created: { organization: boolean; departments: number; templates: number; taxRules: number };
  /** Present only when a NEW activation link was issued in this run. */
  activationUrl?: string;
  ownerStatus: string;
}

export async function runSeed(
  prisma: PrismaClient,
  env: SeedEnv,
  opts: { reissueOwnerInvite?: boolean } = {},
): Promise<SeedResult> {
  // Validate template data against the contracts registry before touching the database.
  for (const t of DEFAULT_TEMPLATES) {
    t.grants.forEach((gr) => permissionGrantSchema.parse(gr));
    t.sensitive.forEach((s) => sensitivePermissionSchema.parse(s));
  }

  return prisma.$transaction(async (tx) => {
    let owner = await tx.user.findUnique({
      where: { email: env.SEED_OWNER_EMAIL },
      include: { ownedOrganization: true },
    });
    let orgCreated = false;
    let organizationId: string;

    if (!owner) {
      const org = await tx.organization.create({
        data: {
          legalName: env.SEED_ORG_LEGAL_NAME,
          tradeName: env.SEED_ORG_TRADE_NAME,
          businessStructure: env.SEED_BUSINESS_STRUCTURE,
        },
      });
      organizationId = org.id;
      orgCreated = true;
      const user = await tx.user.create({
        data: { organizationId, email: env.SEED_OWNER_EMAIL, status: "INVITED" },
      });
      await tx.organization.update({
        where: { id: organizationId },
        data: { ownerUserId: user.id },
      });
      owner = await tx.user.findUniqueOrThrow({
        where: { id: user.id },
        include: { ownedOrganization: true },
      });
    } else {
      if (!owner.ownedOrganization) {
        throw new Error(
          "SEED_OWNER_EMAIL belongs to an existing user who is not the organisation owner; refusing to continue.",
        );
      }
      organizationId = owner.organizationId;
    }

    // Departments: create only the missing codes.
    let departments = 0;
    for (const d of DEFAULT_DEPARTMENTS) {
      const exists = await tx.department.findUnique({
        where: { organizationId_code: { organizationId, code: d.code } },
      });
      if (!exists) {
        await tx.department.create({
          data: { organizationId, code: d.code, name: d.name, isSystem: true },
        });
        departments++;
      }
    }

    // Owner employee record in Administration (no grant rows: the owner's access is implicit).
    const admin = await tx.department.findUniqueOrThrow({
      where: { organizationId_code: { organizationId, code: "ADMIN" } },
    });
    const ownerEmployee = await tx.employee.findUnique({ where: { userId: owner.id } });
    if (!ownerEmployee) {
      const e = await tx.employee.create({
        data: {
          organizationId,
          userId: owner.id,
          name: env.SEED_OWNER_NAME,
          designation: "Owner",
          primaryDepartmentId: admin.id,
        },
      });
      await tx.departmentMembership.create({
        data: { organizationId, employeeId: e.id, departmentId: admin.id, isPrimary: true },
      });
    }

    // Templates: create only the missing names.
    let templates = 0;
    for (const t of DEFAULT_TEMPLATES) {
      const exists = await tx.permissionTemplate.findUnique({
        where: { organizationId_name: { organizationId, name: t.name } },
      });
      if (exists) continue;
      await tx.permissionTemplate.create({
        data: {
          organizationId,
          name: t.name,
          description: t.description,
          maxDiscountBps: t.maxDiscountBps,
          isSystem: true,
          items: {
            // organizationId is taken from the parent template through the composite relation.
            create: t.grants.map((gr) => ({
              module: gr.module as PermissionModule,
              action: gr.action as PermissionAction,
              scope: gr.scope as RecordScope,
            })),
          },
          sensitive: {
            create: t.sensitive.map((s) => ({
              permission: s.replace("sensitive.", "") as DbSensitive,
            })),
          },
        },
      });
      templates++;
    }

    // Financial settings: one row, nothing assumed (no default supply model, invoicing off).
    await tx.financialSetting.upsert({
      where: { organizationId },
      create: { organizationId },
      update: {},
    });

    // Tax rules: only when the organisation has none, all PENDING_CA (never approved by seed).
    let taxRules = 0;
    if ((await tx.taxRule.count({ where: { organizationId } })) === 0) {
      for (const r of DEFAULT_TAX_RULES) {
        await tx.taxRule.create({
          data: {
            organizationId,
            ...r,
            effectiveFrom: new Date(`${r.effectiveFrom}T00:00:00.000Z`),
            conditions: r.conditions as Prisma.InputJsonValue,
            status: "PENDING_CA",
            notificationRef: "Seed: FINANCIAL_AND_GST_RULES §3; awaiting CA approval",
            createdById: owner.id,
          },
        });
        taxRules++;
      }
    }

    // Activation link: issue one if the owner is still INVITED and no live link exists (or on request).
    let activationUrl: string | undefined;
    if (owner.status === "INVITED") {
      const now = new Date();
      if (opts.reissueOwnerInvite) {
        await tx.userInvitation.updateMany({
          where: { userId: owner.id, usedAt: null, revokedAt: null },
          data: { revokedAt: now },
        });
      }
      const live = await tx.userInvitation.findFirst({
        where: { userId: owner.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
      });
      if (!live) {
        const token = generateToken();
        await tx.userInvitation.create({
          data: {
            organizationId,
            userId: owner.id,
            tokenHash: hashToken(token),
            expiresAt: new Date(now.getTime() + ACTIVATION_TTL_MS),
            createdById: owner.id,
          },
        });
        activationUrl = `${env.APP_ORIGIN.replace(/\/$/, "")}/activate#token=${token}`;
      }
    }

    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId: null,
        action: "SEED_RUN",
        entityType: "Organization",
        entityId: organizationId,
        after: {
          orgCreated,
          departments,
          templates,
          taxRules,
          activationIssued: activationUrl !== undefined,
        },
      },
    });

    return {
      organizationId,
      ownerUserId: owner.id,
      created: { organization: orgCreated, departments, templates, taxRules },
      ...(activationUrl ? { activationUrl } : {}),
      ownerStatus: owner.status,
    };
  });
}

async function main(): Promise<void> {
  const parsed = seedEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const keys = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    console.error(`Seed configuration invalid or missing: ${keys}`);
    process.exit(1);
  }
  const env = parsed.data;
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
  });
  try {
    const r = await runSeed(prisma, env, {
      reissueOwnerInvite: process.argv.includes("--reissue-owner-invite"),
    });
    console.log(
      `Organisation ${r.organizationId} (${r.created.organization ? "created" : "existing"}); departments +${r.created.departments}; templates +${r.created.templates}; tax rules +${r.created.taxRules} (pending CA); owner ${r.ownerStatus}.`,
    );
    if (r.activationUrl) {
      console.log("Owner activation link (single use, expires in 72 h; share privately):");
      console.log(r.activationUrl);
    } else if (r.ownerStatus === "INVITED") {
      console.log(
        "Owner activation is pending and a link was already issued. Use --reissue-owner-invite to revoke it and issue a new one.",
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  void main();
}
