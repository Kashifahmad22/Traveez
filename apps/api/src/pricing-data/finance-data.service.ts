/**
 * Exchange rates (append-only), GST registrations and organisation financial settings (D-054).
 */
import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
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
    });
    return rows.map(toGstRegistrationView);
  }

  async create(
    p: Principal,
    b: z.output<typeof createGstRegistrationRequestSchema>,
    meta: Meta,
  ): Promise<GstRegistration> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        if (b.isDefault)
          await tx.gstRegistration.updateMany({
            where: { organizationId: p.organizationId, isDefault: true },
            data: { isDefault: false },
          });
        const created = await tx.gstRegistration.create({
          data: {
            organizationId: p.organizationId,
            gstin: b.gstin,
            stateCode: b.stateCode,
            registrationType: b.registrationType,
            effectiveFrom: fromDay(b.effectiveFrom),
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
      if (typeof e === "object" && e !== null && "code" in e && e.code === "P2002")
        throw new InvalidInputException([
          { path: "gstin", code: "duplicate", message: "This GSTIN is already registered" },
        ]);
      throw e;
    }
  }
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
