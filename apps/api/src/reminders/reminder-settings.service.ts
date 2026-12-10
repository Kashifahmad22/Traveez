/**
 * Payment reminder settings (FIN-003-BE, D-082 (7)): the offsets of the organisation's reminders. With no row the
 * defaults apply (3 days before, 1 day after, version 0); the first save creates the row. A save needs the
 * version it read (409 VERSION_CONFLICT when stale) and is audited with the values before and after. Nothing is
 * re-planned on save: the next daily run (or the next booking write) uses the new values.
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  type PaymentReminderSettings,
  paymentReminderSettingsSchema,
  REMINDER_DEFAULTS,
  type UpdatePaymentReminderSettingsRequest,
} from "@ghar/contracts";
import { AuditService } from "../audit/audit.service";
import { type Principal } from "../access/access-core";
import { VersionConflictException } from "../access/exceptions";
import { type CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";

/** The offsets the planner reads (null = that kind is off). */
export interface ReminderOffsetsRow {
  daysBefore: number | null;
  daysAfter: number | null;
  version: number;
}

/** The defaults as offsets (D-082: 3 days before, 1 day after). */
const DEFAULT_OFFSETS = {
  daysBefore: REMINDER_DEFAULTS.daysBefore,
  daysAfter: REMINDER_DEFAULTS.daysAfter,
};

/** Stored as the epoch when no row exists yet: the defaults were never saved. */
const NEVER_SAVED = new Date(0);

function viewOf(row: ReminderOffsetsRow & { updatedAt: Date }): PaymentReminderSettings {
  return paymentReminderSettingsSchema.parse({
    daysBefore: row.daysBefore,
    daysAfter: row.daysAfter,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  });
}

@Injectable()
export class ReminderSettingsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** The offsets of the organisation inside the caller's transaction (defaults when no row exists). */
  async offsetsOf(
    db: Pick<Tx, "paymentReminderSettings">,
    organizationId: string,
  ): Promise<ReminderOffsetsRow> {
    const row = await db.paymentReminderSettings.findUnique({
      where: { organizationId },
      select: { daysBefore: true, daysAfter: true, version: true },
    });
    return row ?? { ...DEFAULT_OFFSETS, version: 0 };
  }

  async get(p: Principal): Promise<PaymentReminderSettings> {
    const row = await this.prisma.paymentReminderSettings.findUnique({
      where: { organizationId: p.organizationId },
    });
    if (!row) {
      return viewOf({ ...DEFAULT_OFFSETS, version: 0, updatedAt: NEVER_SAVED });
    }
    return viewOf(row);
  }

  /**
   * Saves the offsets under the expected version. The first save inserts the row at the defaults (version 0)
   * with skipDuplicates, so two concurrent first saves cannot both create it: the second one fails the version
   * check. Audited with the values before and after (no amounts).
   */
  async update(
    p: Principal,
    b: UpdatePaymentReminderSettingsRequest,
    meta: CrmMeta,
  ): Promise<PaymentReminderSettings> {
    const org = p.organizationId;
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.paymentReminderSettings.createMany({
        data: [
          {
            organizationId: org,
            daysBefore: REMINDER_DEFAULTS.daysBefore,
            daysAfter: REMINDER_DEFAULTS.daysAfter,
            version: 0,
          },
        ],
        skipDuplicates: true,
      });
      const before = await tx.paymentReminderSettings.findUniqueOrThrow({
        where: { organizationId: org },
      });
      const res = await tx.paymentReminderSettings.updateMany({
        where: { organizationId: org, version: b.expectedVersion },
        data: {
          daysBefore: b.daysBefore,
          daysAfter: b.daysAfter,
          version: { increment: 1 },
        },
      });
      if (res.count !== 1) throw new VersionConflictException(String(before.version));
      const after = await tx.paymentReminderSettings.findUniqueOrThrow({
        where: { organizationId: org },
      });
      await this.audit.record(tx, {
        organizationId: org,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "PAYMENT_REMINDER_SETTINGS_UPDATED",
        entityType: "PaymentReminderSettings",
        entityId: org,
        before: valuesOf(before) as Prisma.InputJsonObject,
        after: valuesOf(after) as Prisma.InputJsonObject,
      });
      return after;
    });
    return viewOf(row);
  }
}

function valuesOf(r: ReminderOffsetsRow): {
  daysBefore: number | null;
  daysAfter: number | null;
  version: number;
} {
  return { daysBefore: r.daysBefore, daysAfter: r.daysAfter, version: r.version };
}
