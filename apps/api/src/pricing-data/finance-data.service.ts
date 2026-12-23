/**
 * Exchange rates (append-only), GST registrations and organisation financial settings (D-054).
 */
import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type FinancialSettings,
  type FinancialSettingsWithMargins,
  financialSettingsSchema,
  financialSettingsWithMarginsSchema,
  type GstRegistration,
  type updateFinancialSettingsRequestSchema,
  type createExchangeRateRequestSchema,
  type createGstRegistrationRequestSchema,
  type ExchangeRate,
} from "@ghar/contracts";
import type { z } from "zod";
import { hasSensitive, type Principal } from "../access/access-core";
import { InvalidInputException, VersionConflictException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../db/prisma.service";
import { type FinancialSetting, Prisma } from "../generated/prisma/client";
import { fromDay, toExchangeRateView, toGstRegistrationView } from "./mappers";
import type { Meta } from "./tax-rules.service";

@Injectable()
export class ExchangeRatesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(p: Principal, q: { currency?: string | undefined; onOrBefore?: string | undefined }) {
    const rows = await this.prisma.exchangeRate.findMany({
      where: {
        organizationId: p.organizationId,
        ...(q.currency ? { currency: q.currency } : {}),
        ...(q.onOrBefore ? { rateDate: { lte: fromDay(q.onOrBefore) } } : {}),
      },
      orderBy: [{ rateDate: "desc" }, { createdAt: "desc" }],
      take: 200,
    });
    return rows.map(toExchangeRateView);
  }

  async create(
    p: Principal,
    b: z.output<typeof createExchangeRateRequestSchema>,
    meta: Meta,
  ): Promise<ExchangeRate> {
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.exchangeRate.create({
        data: {
          organizationId: p.organizationId,
          currency: b.currency,
          // Exact decimal from the validated string: never through a JS number.
          rateToInr: new Prisma.Decimal(b.rateToInr),
          rateDate: fromDay(b.rateDate),
          source: b.source,
          note: b.note ?? null,
          enteredById: p.userId,
        },
      });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "EXCHANGE_RATE_CREATED",
        entityType: "ExchangeRate",
        entityId: created.id,
        after: toExchangeRateView(created) as unknown as Prisma.InputJsonValue,
      });
      return created;
    });
    return toExchangeRateView(row);
  }
}

/** The latest address of a registration (history newest first, take 1). */
const LATEST_ADDRESS_ORDER: Prisma.GstRegistrationAddressOrderByWithRelationInput[] = [
  { createdAt: "desc" },
  { id: "desc" },
];
const LATEST_ADDRESS = { addresses: { orderBy: LATEST_ADDRESS_ORDER, take: 1 } };

@Injectable()
export class GstRegistrationsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(p: Principal): Promise<GstRegistration[]> {
    const rows = await this.prisma.gstRegistration.findMany({
      where: { organizationId: p.organizationId },
      orderBy: [{ isDefault: "desc" }, { effectiveFrom: "desc" }],
      include: LATEST_ADDRESS,
    });
    return rows.map(toGstRegistrationView);
  }

  /**
   * Adds a registration. Never edits other rows: a new default must not overlap any existing
   * default period (end the current one first). The database trigger enforces this under a
   * per-organisation lock, so concurrent writers cannot both succeed.
   */
  async create(
    p: Principal,
    b: z.output<typeof createGstRegistrationRequestSchema>,
    meta: Meta,
  ): Promise<GstRegistration> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.gstRegistration.create({
          data: {
            organizationId: p.organizationId,
            gstin: b.gstin,
            stateCode: b.stateCode,
            registrationType: b.registrationType,
            effectiveFrom: fromDay(b.effectiveFrom),
            effectiveTo: b.effectiveTo === null ? null : fromDay(b.effectiveTo),
            isDefault: b.isDefault,
          },
        });
        await this.audit.record(tx, {
          organizationId: p.organizationId,
          actorUserId: p.userId,
          actorIp: meta.ip,
          requestId: meta.requestId,
          action: "GST_REGISTRATION_CREATED",
          entityType: "GstRegistration",
          entityId: created.id,
          after: toGstRegistrationView(created) as unknown as Prisma.InputJsonValue,
          reason: b.reason,
        });
        return created;
      });
      return toGstRegistrationView(row);
    } catch (e) {
      throw registrationError(e);
    }
  }

  /** Ends an open-ended registration (once). History is kept; nothing is deleted. */
  async end(p: Principal, id: string, b: { effectiveTo: string; reason: string }, meta: Meta) {
    const current = await this.prisma.gstRegistration.findFirst({
      where: { id, organizationId: p.organizationId },
      include: LATEST_ADDRESS,
    });
    if (!current) throw new NotFoundException();
    if (current.effectiveTo !== null)
      throw new InvalidInputException([
        {
          path: "effectiveTo",
          code: "already_ended",
          message: "This registration already has an end date",
        },
      ]);
    if (fromDay(b.effectiveTo) < current.effectiveFrom)
      throw new InvalidInputException([
        {
          path: "effectiveTo",
          code: "before_effective_from",
          message: "Must not be before effectiveFrom",
        },
      ]);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.gstRegistration.update({
          where: { id, organizationId: p.organizationId, effectiveTo: null },
          data: { effectiveTo: fromDay(b.effectiveTo) },
          include: LATEST_ADDRESS,
        });
        await this.audit.record(tx, {
          organizationId: p.organizationId,
          actorUserId: p.userId,
          actorIp: meta.ip,
          requestId: meta.requestId,
          action: "GST_REGISTRATION_ENDED",
          entityType: "GstRegistration",
          entityId: id,
          before: toGstRegistrationView(current) as unknown as Prisma.InputJsonValue,
          after: toGstRegistrationView(updated) as unknown as Prisma.InputJsonValue,
          reason: b.reason,
        });
        return updated;
      });
      return toGstRegistrationView(row);
    } catch (e) {
      if (typeof e === "object" && e !== null && "code" in e && e.code === "P2025")
        throw new InvalidInputException([
          {
            path: "effectiveTo",
            code: "already_ended",
            message: "This registration already has an end date",
          },
        ]);
      throw registrationError(e);
    }
  }

  /**
   * Sets the registration's address (FIN-004, D-092): appends a row to the address history (never edits one);
   * the latest row is the address in use. Audited as GST_REGISTRATION_ADDRESS_SET with the reason.
   */
  async setAddress(
    p: Principal,
    id: string,
    b: {
      address: { line1: string; line2?: string | undefined; city: string; pincode: string };
      reason: string;
    },
    meta: Meta,
  ): Promise<GstRegistration> {
    const row = await this.prisma.$transaction(async (tx) => {
      const current = await tx.gstRegistration.findFirst({
        where: { id, organizationId: p.organizationId },
        select: { id: true },
      });
      if (!current) throw new NotFoundException();
      await tx.gstRegistrationAddress.create({
        data: {
          organizationId: p.organizationId,
          gstRegistrationId: id,
          line1: b.address.line1,
          line2: b.address.line2 ?? null,
          city: b.address.city,
          pincode: b.address.pincode,
          createdById: p.employeeId,
        },
      });
      const updated = await tx.gstRegistration.findFirstOrThrow({
        where: { id, organizationId: p.organizationId },
        include: LATEST_ADDRESS,
      });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "GST_REGISTRATION_ADDRESS_SET",
        entityType: "GstRegistration",
        entityId: id,
        after: toGstRegistrationView(updated) as unknown as Prisma.InputJsonValue,
        reason: b.reason,
      });
      return updated;
    });
    return toGstRegistrationView(row);
  }
}

/** Maps database refusals to field errors (unique GSTIN, overlapping default periods). */
function registrationError(e: unknown): unknown {
  if (typeof e === "object" && e !== null && "code" in e && e.code === "P2002")
    return new InvalidInputException([
      { path: "gstin", code: "duplicate", message: "This GSTIN is already registered" },
    ]);
  if (mentions(e, "periods overlap"))
    return new InvalidInputException([
      {
        path: "effectiveFrom",
        code: "default_period_overlap",
        message: "Overlaps another default registration period; end that one first",
      },
    ]);
  return e;
}

function mentions(e: unknown, marker: string): boolean {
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
export class FinancialSettingsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** The settings row; every organisation has one (seed and migration backfill). */
  load(organizationId: string): Promise<FinancialSetting> {
    return this.prisma.financialSetting.findUniqueOrThrow({ where: { organizationId } });
  }

  /** The margin floor is omitted entirely without sensitive.margins. */
  view(p: Principal, s: FinancialSetting): FinancialSettings | FinancialSettingsWithMargins {
    const base = {
      defaultSupplyModel: s.defaultSupplyModel,
      fxBufferBps: s.fxBufferBps,
      taxPresentation: s.taxPresentation,
      allowForeignQuoteCurrency: s.allowForeignQuoteCurrency,
      tcsEnabled: s.tcsEnabled,
      invoiceRoundOff: s.invoiceRoundOff,
      forbidSelfApproval: s.forbidSelfApproval,
      productionInvoicingEnabled: s.productionInvoicingEnabled,
      version: s.version,
      updatedAt: s.updatedAt.toISOString(),
    };
    return hasSensitive(p, "sensitive.margins")
      ? financialSettingsWithMarginsSchema.parse({ ...base, marginFloorBps: s.marginFloorBps })
      : financialSettingsSchema.parse(base);
  }

  async get(p: Principal) {
    return this.view(p, await this.load(p.organizationId));
  }

  async update(p: Principal, b: z.output<typeof updateFinancialSettingsRequestSchema>, meta: Meta) {
    if (b.marginFloorBps !== undefined && !hasSensitive(p, "sensitive.margins"))
      throw new ForbiddenException();
    const row = await this.prisma.$transaction(async (tx) => {
      const before = await tx.financialSetting.findUniqueOrThrow({
        where: { organizationId: p.organizationId },
      });
      const n = await tx.financialSetting.updateMany({
        where: { organizationId: p.organizationId, version: b.expectedVersion },
        data: {
          defaultSupplyModel: b.defaultSupplyModel,
          fxBufferBps: b.fxBufferBps,
          taxPresentation: b.taxPresentation,
          allowForeignQuoteCurrency: b.allowForeignQuoteCurrency,
          tcsEnabled: b.tcsEnabled,
          invoiceRoundOff: b.invoiceRoundOff,
          forbidSelfApproval: b.forbidSelfApproval,
          ...(b.marginFloorBps !== undefined ? { marginFloorBps: b.marginFloorBps } : {}),
          version: { increment: 1 },
        },
      });
      if (n.count !== 1) throw new VersionConflictException(String(before.version));
      const after = await tx.financialSetting.findUniqueOrThrow({
        where: { organizationId: p.organizationId },
      });
      const plain = (s: FinancialSetting) => ({ ...s, updatedAt: s.updatedAt.toISOString() });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "FINANCIAL_SETTINGS_UPDATED",
        entityType: "FinancialSetting",
        entityId: p.organizationId,
        before: plain(before) as unknown as Prisma.InputJsonValue,
        after: plain(after) as unknown as Prisma.InputJsonValue,
        reason: b.reason,
      });
      return after;
    });
    return this.view(p, row);
  }
}
