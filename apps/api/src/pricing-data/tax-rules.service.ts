/**
 * Tax rules (D-054): drafts are edited by `gst.edit` holders and submitted for CA review; only the
 * owner records a CA approval (with the CA's identity and reference) or retires a rule. Approved
 * rules are immutable (database trigger). Every change is audited in the same transaction.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type {
  ApproveTaxRuleRequest,
  CreateTaxRuleRequest,
  TaxRule,
  TaxRuleStatus,
} from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { InvalidInputException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../db/prisma.service";
import type { Prisma, TaxRule as DbTaxRule } from "../generated/prisma/client";
import { fromDay, toDay, toTaxRuleView } from "./mappers";

export interface Meta {
  ip?: string | undefined;
  requestId?: string | undefined;
}

function ruleData(b: CreateTaxRuleRequest) {
  return {
    code: b.code,
    name: b.name,
    taxType: b.taxType,
    side: b.side,
    supplyModels: b.supplyModels,
    categories: b.categories,
    sac: b.sac,
    rateBps: b.rateBps,
    itcPolicy: b.itcPolicy,
    valuationMethod: b.valuationMethod,
    posMethod: b.posMethod,
    conditions: b.conditions as Prisma.InputJsonValue,
    effectiveFrom: fromDay(b.effectiveFrom),
    effectiveTo: b.effectiveTo === null ? null : fromDay(b.effectiveTo),
    notificationRef: b.notificationRef,
  };
}

const isUnique = (e: unknown) =>
  typeof e === "object" && e !== null && "code" in e && e.code === "P2002";

/** Message of an integrity trigger anywhere in a driver error chain. */
function triggerMessage(e: unknown, marker: string): boolean {
  const seen = new Set<unknown>();
  const visit = (v: unknown): boolean => {
    if (v === null || v === undefined || seen.has(v)) return false;
    if (typeof v === "string") return v.includes(marker);
    if (typeof v !== "object") return false;
    seen.add(v);
    if (v instanceof Error && v.message.includes(marker)) return true;
    return Object.values(v as Record<string, unknown>).some(visit);
  };
  return visit(e);
}

@Injectable()
export class TaxRulesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(p: Principal, q: { status?: TaxRuleStatus | undefined; code?: string | undefined }) {
    const rows = await this.prisma.taxRule.findMany({
      where: {
        organizationId: p.organizationId,
        ...(q.status ? { status: q.status } : {}),
        ...(q.code ? { code: q.code } : {}),
      },
      orderBy: [{ code: "asc" }, { effectiveFrom: "asc" }],
    });
    return rows.map(toTaxRuleView);
  }

  private async load(org: string, id: string): Promise<DbTaxRule> {
    const r = await this.prisma.taxRule.findFirst({ where: { id, organizationId: org } });
    if (!r) throw new NotFoundException();
    return r;
  }

  async get(p: Principal, id: string): Promise<TaxRule> {
    return toTaxRuleView(await this.load(p.organizationId, id));
  }

  async create(p: Principal, b: CreateTaxRuleRequest, meta: Meta): Promise<TaxRule> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.taxRule.create({
          data: {
            organizationId: p.organizationId,
            createdById: p.userId,
            status: "DRAFT",
            ...ruleData(b),
          },
        });
        await this.audit.record(tx, {
          organizationId: p.organizationId,
          actorUserId: p.userId,
          actorIp: meta.ip,
          requestId: meta.requestId,
          action: "TAX_RULE_CREATED",
          entityType: "TaxRule",
          entityId: created.id,
          after: toTaxRuleView(created) as unknown as Prisma.InputJsonValue,
          reason: b.reason,
        });
        return created;
      });
      return toTaxRuleView(row);
    } catch (e) {
      if (isUnique(e))
        throw new InvalidInputException([
          {
            path: "effectiveFrom",
            code: "duplicate",
            message: "This code already has a rule starting on that date",
          },
        ]);
      throw e;
    }
  }

  /** Changes status (and optionally fields) only if the row is still in `from`. */
  private async transition(
    p: Principal,
    id: string,
    from: TaxRuleStatus,
    data: Prisma.TaxRuleUncheckedUpdateInput,
    action: string,
    reason: string | undefined,
    meta: Meta,
  ): Promise<TaxRule> {
    const current = await this.load(p.organizationId, id);
    if (current.status !== from)
      throw new InvalidInputException([
        { path: "status", code: "invalid_status", message: `Rule must be ${from}` },
      ]);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        // The status condition makes the change atomic: a concurrent transition loses (P2025).
        const after = await tx.taxRule.update({
          where: { id, organizationId: p.organizationId, status: from },
          data,
        });
        await this.audit.record(tx, {
          organizationId: p.organizationId,
          actorUserId: p.userId,
          actorIp: meta.ip,
          requestId: meta.requestId,
          action,
          entityType: "TaxRule",
          entityId: id,
          before: toTaxRuleView(current) as unknown as Prisma.InputJsonValue,
          after: toTaxRuleView(after) as unknown as Prisma.InputJsonValue,
          ...(reason !== undefined ? { reason } : {}),
        });
        return after;
      });
      return toTaxRuleView(row);
    } catch (e) {
      if (typeof e === "object" && e !== null && "code" in e && e.code === "P2025")
        throw new InvalidInputException([
          { path: "status", code: "invalid_status", message: `Rule must be ${from}` },
        ]);
      if (isUnique(e))
        throw new InvalidInputException([
          {
            path: "effectiveFrom",
            code: "duplicate",
            message: "This code already has a rule starting on that date",
          },
        ]);
      if (triggerMessage(e, "overlap"))
        throw new InvalidInputException([
          {
            path: "effectiveFrom",
            code: "approved_range_overlap",
            message: "Overlaps an approved version of this code",
          },
        ]);
      throw e;
    }
  }

  update(p: Principal, id: string, b: CreateTaxRuleRequest, meta: Meta) {
    return this.transition(p, id, "DRAFT", ruleData(b), "TAX_RULE_UPDATED", b.reason, meta);
  }

  submit(p: Principal, id: string, reason: string, meta: Meta) {
    return this.transition(
      p,
      id,
      "DRAFT",
      { status: "PENDING_CA" },
      "TAX_RULE_SUBMITTED",
      reason,
      meta,
    );
  }

  /** Owner only (guard). Records what the owner states about the CA's approval; verifies nothing. */
  async approve(p: Principal, id: string, b: ApproveTaxRuleRequest, meta: Meta) {
    const rule = await this.load(p.organizationId, id);
    const overlapping = await this.prisma.taxRule.findFirst({
      where: {
        organizationId: p.organizationId,
        code: rule.code,
        status: "APPROVED",
        id: { not: id },
        effectiveFrom: rule.effectiveTo ? { lte: rule.effectiveTo } : {},
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: rule.effectiveFrom } }],
      },
    });
    if (overlapping && rule.status === "PENDING_CA")
      throw new InvalidInputException([
        {
          path: "effectiveFrom",
          code: "approved_range_overlap",
          message: `Overlaps approved version from ${toDay(overlapping.effectiveFrom)}; retire it first`,
        },
      ]);
    return this.transition(
      p,
      id,
      "PENDING_CA",
      {
        status: "APPROVED",
        caName: b.caName,
        caMembershipNumber: b.caMembershipNumber,
        caFirmName: b.caFirmName,
        caApprovalDate: fromDay(b.caApprovalDate),
        caApprovalReference: b.caApprovalReference,
        caApprovalNote: b.note,
        approvalRecordedById: p.userId,
        approvalRecordedAt: new Date(),
      },
      "TAX_RULE_APPROVED",
      undefined,
      meta,
    );
  }

  /** Owner only (guard). The rule stays on record (and in old snapshots); it stops applying. */
  async retire(
    p: Principal,
    id: string,
    b: { effectiveTo?: string | undefined; reason: string },
    meta: Meta,
  ) {
    const rule = await this.load(p.organizationId, id);
    const effectiveTo = b.effectiveTo === undefined ? rule.effectiveTo : fromDay(b.effectiveTo);
    if (effectiveTo !== null && effectiveTo < rule.effectiveFrom)
      throw new InvalidInputException([
        {
          path: "effectiveTo",
          code: "before_effective_from",
          message: "Must not be before effectiveFrom",
        },
      ]);
    return this.transition(
      p,
      id,
      "APPROVED",
      { status: "RETIRED", effectiveTo },
      "TAX_RULE_RETIRED",
      b.reason,
      meta,
    );
  }
}
