/**
 * Quotation engine (QUO-001-BE, D-076). Every decision goes through the record scope of the quotation
 * and the visibility of its enquiry (404 otherwise). Every mutation: scoped load → one transaction
 * (enquiry, customer and itinerary locks, quotation row lock FOR UPDATE, version check, state and
 * archive guards, engine run, write, audit row) → view. The audit row commits or rolls back with the
 * change. Audit rows carry ids, version numbers, line counts, changed field names and approval-reason
 * codes only: never amounts, descriptions, notes or decision comments.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type ItineraryDetail,
  type QuotationCustomerView,
  type QuotationDetail,
  type QuotationSummary,
  type QuotationVersion,
  type replaceDraftPricingRequestSchema,
  type SupplyModel,
  type updateDraftContentRequestSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { can, type Principal } from "../access/access-core";
import {
  InvalidInputException,
  PermissionDeniedException,
  VersionConflictException,
} from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import { CustomerAccessService } from "../customers/customer-access.service";
import type { CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import { EnquiryAccessService } from "../enquiries/enquiry-access.service";
import { Prisma } from "../generated/prisma/client";
import { ItineraryAccessService } from "../itineraries/itinerary-access.service";
import { availabilityOf } from "../itineraries/itinerary-plan";
import { dbDate } from "../itineraries/itinerary-header";
import { lockEnquiryState, lockItinerary, enquiryClosed } from "../itineraries/itinerary-lock";
import {
  detailOf as itineraryDetailOf,
  ITINERARY_DETAIL_INCLUDE,
  referencedIds,
} from "../itineraries/itinerary-views";
import { QuotationDocumentsService } from "./quotation-documents.service";
import { FinancialSettingsService } from "../pricing-data/finance-data.service";
import { PricingDataResolver } from "../pricing-data/resolver.service";
import {
  allocateQuotationSeq,
  kolkataToday,
  kolkataYear,
  lockQuotation,
  quotationNumber,
  quotationRule,
} from "./quotation-lock";
import { toJsonInput } from "./quotation-json";
import { approvalReasonsOf, prefillLines, selfApprovalForbidden } from "./quotation-rules";
import { QuotationAccessService } from "./quotation-access.service";
import {
  buildPricingRequest,
  encodeStoredEngine,
  type PricedLineInput,
  remapStoredEngine,
  runPricing,
} from "./quotation-pricing";
import {
  customerViewOf,
  detailOf,
  isCostingAudience,
  itinerarySnapshotOf,
  missingCostingKey,
  QUOTATION_CORE_INCLUDE,
  QUOTATION_LINES_ORDER,
  type QuotationCoreRow,
  summaryOf,
  type VersionRow,
  versionOf,
} from "./quotation-views";

type CreateBody = { itineraryId: string };
type PricingBody = z.output<typeof replaceDraftPricingRequestSchema>;
type ContentBody = z.output<typeof updateDraftContentRequestSchema>;
type QuotationState = QuotationVersion["state"];

/** The customer-facing fields of a version that PATCH draft/content may change. */
const CONTENT_FIELDS = [
  "validUntil",
  "inclusions",
  "exclusions",
  "termsText",
  "paymentTermsText",
  "notesToCustomer",
] as const;
type QuotationListResult = { items: QuotationSummary[] };

@Injectable()
export class QuotationsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(QuotationAccessService) private readonly access: QuotationAccessService,
    @Inject(ItineraryAccessService) private readonly itineraries: ItineraryAccessService,
    @Inject(EnquiryAccessService) private readonly enquiries: EnquiryAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PricingDataResolver) private readonly resolver: PricingDataResolver,
    @Inject(FinancialSettingsService) private readonly settings: FinancialSettingsService,
    @Inject(QuotationDocumentsService) private readonly documents: QuotationDocumentsService,
    @Inject(CustomerAccessService) private readonly customers: CustomerAccessService,
  ) {}

  /** The quotations of one enquiry the caller may see (quotations.view record scope). */
  async list(p: Principal, enquiryId: string): Promise<QuotationListResult> {
    if (!(await this.enquiries.inScope(p, "enquiries.view", enquiryId))) {
      throw new NotFoundException();
    }
    const rows = await this.prisma.quotation.findMany({
      where: {
        AND: [await this.access.listWhere(p), { enquiryId }],
      },
      include: {
        ...QUOTATION_CORE_INCLUDE,
        versions: {
          orderBy: { versionNo: "desc" },
          take: 1,
          select: { versionNo: true, state: true, engineResult: true },
        },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return {
      items: rows.map((r): QuotationSummary => {
        const newest = r.versions[0];
        if (!newest) throw new Error(`quotation ${r.id} has no version`);
        return summaryOf(r, newest);
      }),
    };
  }

  async get(p: Principal, id: string): Promise<QuotationDetail> {
    const q = await this.access.loadScoped(p, "quotations.view", id);
    return this.toDetail(p, q);
  }

  /** One version, for the caller's audience. */
  async version(p: Principal, id: string, versionNo: number): Promise<QuotationVersion> {
    const q = await this.access.loadScoped(p, "quotations.view", id);
    const v = await this.prisma.quotationVersion.findFirst({
      where: { quotationId: q.id, organizationId: p.organizationId, versionNo },
      include: { lines: { orderBy: QUOTATION_LINES_ORDER } },
    });
    if (!v) throw new NotFoundException();
    return versionOf(isCostingAudience(p) ? "COSTING" : "SALES", v);
  }

  /** The customer model of an APPROVED version (D-077): 404 when missing, 422 when not approved. */
  async customerView(p: Principal, id: string, versionNo: number): Promise<QuotationCustomerView> {
    const q = await this.access.loadScoped(p, "quotations.view", id);
    const v = await this.prisma.quotationVersion.findFirst({
      where: { quotationId: q.id, organizationId: p.organizationId, versionNo },
      include: { lines: { orderBy: QUOTATION_LINES_ORDER } },
    });
    if (!v) throw new NotFoundException();
    if (v.state !== "APPROVED") {
      throw quotationRule("version_not_approved", "Only an approved version has a customer view");
    }
    return customerViewOf(q, v);
  }

  /**
   * A new quotation for an itinerary option (one per option): version 1 DRAFT with lines pre-filled
   * from the itinerary and its inclusions and exclusions copied. The itinerary and its enquiry must
   * be visible to the caller.
   */
  async create(p: Principal, b: CreateBody, meta: CrmMeta): Promise<QuotationDetail> {
    const it = await this.prisma.itinerary.findFirst({
      where: { id: b.itineraryId, organizationId: p.organizationId },
      include: ITINERARY_DETAIL_INCLUDE,
    });
    if (!it || !(await this.itineraries.canAccess(p, "itineraries.view", it))) {
      throw new NotFoundException();
    }
    if (!(await this.enquiries.inScope(p, "enquiries.view", it.enquiryId))) {
      throw new NotFoundException();
    }
    const enquiry = await this.prisma.enquiry.findFirstOrThrow({
      where: { id: it.enquiryId, organizationId: p.organizationId },
      select: { customerId: true },
    });
    const creator = await this.prisma.employee.findFirstOrThrow({
      where: { id: p.employeeId, organizationId: p.organizationId },
      select: { primaryDepartmentId: true },
    });
    const now = new Date();
    const quotationId = await this.prisma.$transaction(async (tx) => {
      const enq = await lockEnquiryState(tx, p.organizationId, it.enquiryId, false);
      if (enquiryClosed(enq)) {
        throw quotationRule(
          "enquiry_archived",
          "Restore the enquiry and its customer before quoting",
        );
      }
      const lock = await lockItinerary(tx, p.organizationId, it.id);
      if (lock.archivedAt !== null) {
        throw quotationRule("itinerary_archived", "Restore the itinerary before quoting it");
      }
      const existing = await tx.quotation.findFirst({
        where: { itineraryId: it.id, organizationId: p.organizationId },
        select: { id: true },
      });
      if (existing) {
        throw quotationRule("quotation_exists", "This itinerary option already has a quotation");
      }
      // Fresh read under the lock: the days and items the quotation is built from.
      const itRow = await tx.itinerary.findUniqueOrThrow({
        where: { id: it.id, organizationId: p.organizationId },
        include: ITINERARY_DETAIL_INCLUDE,
      });
      const lines = prefillLines(itRow.days);
      const seq = await allocateQuotationSeq(tx, p.organizationId);
      const created = await tx.quotation.create({
        data: {
          organizationId: p.organizationId,
          enquiryId: it.enquiryId,
          itineraryId: it.id,
          customerId: enquiry.customerId,
          number: quotationNumber(kolkataYear(now), seq),
          ownerId: p.employeeId,
          createdById: p.employeeId,
          departmentId: creator.primaryDepartmentId,
        },
        select: { id: true, number: true },
      });
      await tx.quotationVersion.create({
        data: {
          organizationId: p.organizationId,
          quotationId: created.id,
          versionNo: 1,
          state: "DRAFT",
          inclusions: [...itRow.inclusions],
          exclusions: [...itRow.exclusions],
          createdById: p.employeeId,
          lines: {
            create: lines.map((l, i) => ({ ...l, sortOrder: i })),
          },
        },
      });
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "QUOTATION_CREATED",
        entityType: "Quotation",
        entityId: created.id,
        after: {
          itineraryId: it.id,
          enquiryId: it.enquiryId,
          versionNo: 1,
          lineCount: lines.length,
        } as Prisma.InputJsonObject,
      });
      return created.id;
    });
    return this.detailById(p, quotationId);
  }

  /** Replaces the lines of the DRAFT and prices them. COSTING audience only (the request carries costs). */
  async replaceDraftPricing(
    p: Principal,
    id: string,
    b: PricingBody,
    meta: CrmMeta,
  ): Promise<QuotationDetail> {
    const cur = await this.access.loadScoped(p, "quotations.edit", id);
    const missing = missingCostingKey(p);
    if (missing !== null) throw new PermissionDeniedException(missing);
    if (
      b.targetGrandTotalPaise !== undefined &&
      (b.quoteDiscount !== undefined || b.lines.some((l) => l.discount !== undefined))
    ) {
      throw new InvalidInputException([
        {
          path: "targetGrandTotalPaise",
          code: "custom",
          message: "A target price cannot be combined with discounts",
        },
      ]);
    }
    await this.prisma.$transaction(async (tx) => {
      await this.lockChain(tx, p, cur);
      const q = await lockQuotation(tx, p.organizationId, id);
      if (b.expectedVersion !== q.version) throw new VersionConflictException(String(q.version));
      const newest = await this.newestVersion(tx, p.organizationId, id);
      if (newest.state !== "DRAFT") {
        throw quotationRule("version_locked", "A finalised version can not be priced; revise it");
      }
      const customer = await tx.customer.findFirstOrThrow({
        where: { id: cur.customerId, organizationId: p.organizationId },
        select: { stateCode: true, gstin: true },
      });
      const lineIds = b.lines.map(() => randomUUID());
      const inputs: PricedLineInput[] = b.lines.map((l, i) => ({
        id: lineIds[i] as string,
        sortOrder: i,
        category: l.category,
        description: l.description,
        quantity: l.quantity,
        costCurrency: l.unitCost.currency,
        unitCostMinor: BigInt(l.unitCost.amountMinor),
        supplierTaxRuleCode: l.supplierTaxRuleCode,
        supplierPriceIncludesTax: l.supplierPriceIncludesTax,
        markup: l.markup,
        discount: l.discount ?? null,
        unitDays: l.unitDays ?? null,
        propertyStateCode: l.propertyStateCode ?? null,
      }));
      const quoteDate = kolkataToday();
      const req = buildPricingRequest({
        quoteDate,
        customer,
        supplyModel: (b.supplyModel ?? null) as SupplyModel | null,
        isOverseasPackage: b.isOverseasPackage,
        quoteDiscount: b.quoteDiscount ?? null,
        targetGrandTotalPaise:
          b.targetGrandTotalPaise === undefined ? null : BigInt(b.targetGrandTotalPaise),
        lines: inputs,
      });
      const stored = await runPricing(this.pricingDeps(), p, req);
      await this.writeLines(tx, p.organizationId, newest.id, inputs);
      await tx.quotationVersion.update({
        where: { id: newest.id },
        data: {
          supplyModel: b.supplyModel ?? null,
          isOverseasPackage: b.isOverseasPackage,
          quoteDiscount:
            b.quoteDiscount === undefined ? Prisma.DbNull : toJsonInput(b.quoteDiscount),
          targetGrandTotalPaise:
            b.targetGrandTotalPaise === undefined ? null : BigInt(b.targetGrandTotalPaise),
          quoteDate: dbDate(quoteDate),
          engineResult: toJsonInput(encodeStoredEngine(stored, lineIds)),
        },
      });
      await this.bump(tx, p.organizationId, id, b.expectedVersion);
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "QUOTATION_PRICED",
        entityType: "Quotation",
        entityId: id,
        after: { versionNo: newest.versionNo, lineCount: inputs.length } as Prisma.InputJsonObject,
      });
    });
    return this.detailById(p, id);
  }

  /** Customer-facing text of the DRAFT (any audience). Only the fields sent are changed. */
  async updateContent(
    p: Principal,
    id: string,
    b: ContentBody,
    meta: CrmMeta,
  ): Promise<QuotationDetail> {
    await this.access.loadScoped(p, "quotations.edit", id);
    await this.prisma.$transaction(async (tx) => {
      const q = await lockQuotation(tx, p.organizationId, id);
      if (b.expectedVersion !== q.version) throw new VersionConflictException(String(q.version));
      const newest = await this.newestVersion(tx, p.organizationId, id);
      if (newest.state !== "DRAFT") {
        throw quotationRule("version_locked", "A finalised version can not be edited; revise it");
      }
      const current: Record<(typeof CONTENT_FIELDS)[number], unknown> = {
        validUntil:
          newest.validUntil === null ? null : newest.validUntil.toISOString().slice(0, 10),
        inclusions: newest.inclusions,
        exclusions: newest.exclusions,
        termsText: newest.termsText,
        paymentTermsText: newest.paymentTermsText,
        notesToCustomer: newest.notesToCustomer,
      };
      const requested: Partial<Record<(typeof CONTENT_FIELDS)[number], unknown>> = {};
      for (const f of CONTENT_FIELDS) if (b[f] !== undefined) requested[f] = b[f];
      const changedFields = CONTENT_FIELDS.filter(
        (f) => f in requested && JSON.stringify(requested[f]) !== JSON.stringify(current[f]),
      );
      if (changedFields.length === 0) return;
      const data: Prisma.QuotationVersionUpdateManyMutationInput = {};
      if (changedFields.includes("validUntil")) data.validUntil = dbDate(b.validUntil ?? null);
      if (changedFields.includes("inclusions"))
        data.inclusions = { set: [...(b.inclusions ?? [])] };
      if (changedFields.includes("exclusions"))
        data.exclusions = { set: [...(b.exclusions ?? [])] };
      if (changedFields.includes("termsText")) data.termsText = b.termsText ?? null;
      if (changedFields.includes("paymentTermsText"))
        data.paymentTermsText = b.paymentTermsText ?? null;
      if (changedFields.includes("notesToCustomer"))
        data.notesToCustomer = b.notesToCustomer ?? null;
      await tx.quotationVersion.update({ where: { id: newest.id }, data });
      await this.bump(tx, p.organizationId, id, b.expectedVersion);
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "QUOTATION_CONTENT_UPDATED",
        entityType: "Quotation",
        entityId: id,
        after: { versionNo: newest.versionNo, changedFields } as Prisma.InputJsonObject,
      });
    });
    return this.detailById(p, id);
  }

  /**
   * Locks the DRAFT: re-prices every line at today's date, stores the engine result, the pricing
   * snapshot and the cost-free itinerary, and sets the state (APPROVED, or PENDING_APPROVAL when an
   * approval reason applies). The version is immutable from here on.
   */
  async finalize(
    p: Principal,
    id: string,
    expectedVersion: number,
    meta: CrmMeta,
  ): Promise<QuotationDetail> {
    const cur = await this.access.loadScoped(p, "quotations.edit", id);
    await this.prisma.$transaction(async (tx) => {
      await this.lockChain(tx, p, cur);
      const q = await lockQuotation(tx, p.organizationId, id);
      if (expectedVersion !== q.version) throw new VersionConflictException(String(q.version));
      const newest = await this.newestVersion(tx, p.organizationId, id);
      if (newest.state !== "DRAFT") {
        throw quotationRule("version_locked", "This version is already finalised");
      }
      if (newest.lines.length === 0 || newest.lines.some((l) => l.costCurrency === null)) {
        throw quotationRule("pricing_incomplete", "Every line must be priced before finalising");
      }
      const customer = await tx.customer.findFirstOrThrow({
        where: { id: cur.customerId, organizationId: p.organizationId },
        select: { displayName: true, stateCode: true, gstin: true },
      });
      const itRow = await tx.itinerary.findUniqueOrThrow({
        where: { id: cur.itineraryId, organizationId: p.organizationId },
        include: ITINERARY_DETAIL_INCLUDE,
      });
      const refs = referencedIds(itRow);
      const avail = await availabilityOf(tx, p.organizationId, refs.hotelIds, refs.vehicleIds);
      const itinerarySnapshot: ItineraryDetail = itineraryDetailOf(itRow, avail, []);

      const today = kolkataToday();
      const lines = newest.lines.map((l) => ({ ...l }));
      const req = buildPricingRequest({
        quoteDate: today,
        customer,
        supplyModel: newest.supplyModel,
        isOverseasPackage: newest.isOverseasPackage,
        quoteDiscount: newest.quoteDiscount,
        targetGrandTotalPaise: newest.targetGrandTotalPaise,
        lines,
      });
      const stored = await runPricing(this.pricingDeps(), p, req);
      const employee = await tx.employee.findFirst({
        where: { id: p.employeeId, organizationId: p.organizationId },
        select: { maxDiscountBps: true },
      });
      const settings = await this.settings.load(p.organizationId);
      const reasons = approvalReasonsOf(
        stored.result.totals,
        employee?.maxDiscountBps ?? 0,
        settings.marginFloorBps,
      );
      const state: QuotationState = reasons.length > 0 ? "PENDING_APPROVAL" : "APPROVED";
      const res = await tx.quotationVersion.updateMany({
        where: { id: newest.id, organizationId: p.organizationId, state: "DRAFT" },
        data: {
          state,
          quoteDate: dbDate(today),
          engineResult: toJsonInput(
            encodeStoredEngine(
              stored,
              lines.map((l) => l.id),
            ),
          ),
          itinerarySnapshot: itinerarySnapshotOf(itinerarySnapshot),
          customerName: customer.displayName,
          approvalReasons: { set: reasons },
          finalizedById: p.employeeId,
          finalizedAt: new Date(),
        },
      });
      if (res.count === 0)
        throw quotationRule("version_locked", "This version is already finalised");
      await this.bump(tx, p.organizationId, id, expectedVersion);
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "QUOTATION_FINALIZED",
        entityType: "Quotation",
        entityId: id,
        after: {
          versionNo: newest.versionNo,
          state,
          approvalReasons: reasons,
        } as Prisma.InputJsonObject,
      });
    });
    return this.detailById(p, id);
  }

  /** PENDING_APPROVAL → APPROVED. Needs quotations.approve and the record scope of that key. */
  async approve(
    p: Principal,
    id: string,
    expectedVersion: number,
    comment: string | undefined,
    meta: CrmMeta,
  ) {
    return this.decide(p, id, expectedVersion, "APPROVED", comment ?? null, meta);
  }

  /** PENDING_APPROVAL → REJECTED. A comment is required (validated by the contract). */
  async reject(p: Principal, id: string, expectedVersion: number, comment: string, meta: CrmMeta) {
    return this.decide(p, id, expectedVersion, "REJECTED", comment, meta);
  }

  private async decide(
    p: Principal,
    id: string,
    expectedVersion: number,
    decision: "APPROVED" | "REJECTED",
    comment: string | null,
    meta: CrmMeta,
  ): Promise<QuotationDetail> {
    await this.access.loadScoped(p, "quotations.approve", id);
    await this.prisma.$transaction(async (tx) => {
      const q = await lockQuotation(tx, p.organizationId, id);
      if (expectedVersion !== q.version) throw new VersionConflictException(String(q.version));
      const newest = await this.newestVersion(tx, p.organizationId, id);
      if (newest.state !== "PENDING_APPROVAL") {
        throw quotationRule(
          "not_pending_approval",
          "Only a version awaiting approval can be decided",
        );
      }
      // QUO-003 (D-088): the finaliser cannot approve their own version while the setting is on.
      if (decision === "APPROVED") {
        const settings = await this.settings.load(p.organizationId);
        if (
          selfApprovalForbidden({
            forbidSelfApproval: settings.forbidSelfApproval,
            callerIsOwner: p.isOwner,
            callerEmployeeId: p.employeeId,
            finalizedById: newest.finalizedById,
          })
        ) {
          throw quotationRule(
            "self_approval_forbidden",
            "The employee who finalised this quotation cannot approve it",
          );
        }
      }
      const res = await tx.quotationVersion.updateMany({
        where: { id: newest.id, organizationId: p.organizationId, state: "PENDING_APPROVAL" },
        data: {
          state: decision,
          decidedById: p.employeeId,
          decidedAt: new Date(),
          decisionComment: comment,
        },
      });
      if (res.count === 0) {
        throw quotationRule(
          "not_pending_approval",
          "Only a version awaiting approval can be decided",
        );
      }
      await this.bump(tx, p.organizationId, id, expectedVersion);
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: decision === "APPROVED" ? "QUOTATION_APPROVED" : "QUOTATION_REJECTED",
        entityType: "Quotation",
        entityId: id,
        after: { versionNo: newest.versionNo } as Prisma.InputJsonObject,
      });
    });
    return this.detailById(p, id);
  }

  /** A new DRAFT copied from the newest (non-DRAFT) version; earlier versions are never touched. */
  async revise(
    p: Principal,
    id: string,
    expectedVersion: number,
    meta: CrmMeta,
  ): Promise<QuotationDetail> {
    const cur = await this.access.loadScoped(p, "quotations.edit", id);
    await this.prisma.$transaction(async (tx) => {
      await this.lockChain(tx, p, cur);
      const q = await lockQuotation(tx, p.organizationId, id);
      if (expectedVersion !== q.version) throw new VersionConflictException(String(q.version));
      const newest = await this.newestVersion(tx, p.organizationId, id);
      if (newest.state === "DRAFT") {
        throw quotationRule("draft_exists", "The newest version is still a draft");
      }
      const newIds = newest.lines.map(() => randomUUID());
      const idMap = new Map(newest.lines.map((l, i) => [l.id, newIds[i] as string]));
      const created = await tx.quotationVersion.create({
        data: {
          organizationId: p.organizationId,
          quotationId: id,
          versionNo: newest.versionNo + 1,
          state: "DRAFT",
          validUntil: newest.validUntil,
          inclusions: [...newest.inclusions],
          exclusions: [...newest.exclusions],
          termsText: newest.termsText,
          paymentTermsText: newest.paymentTermsText,
          notesToCustomer: newest.notesToCustomer,
          supplyModel: newest.supplyModel,
          isOverseasPackage: newest.isOverseasPackage,
          quoteDiscount: newest.quoteDiscount ?? Prisma.DbNull,
          targetGrandTotalPaise: newest.targetGrandTotalPaise,
          engineResult:
            newest.engineResult === null
              ? Prisma.DbNull
              : toJsonInput(remapStoredEngine(newest.engineResult, idMap)),
          createdById: p.employeeId,
          lines: {
            create: newest.lines.map((l, i) => ({
              id: newIds[i] as string,
              sortOrder: l.sortOrder,
              category: l.category,
              description: l.description,
              quantity: l.quantity,
              costCurrency: l.costCurrency,
              unitCostMinor: l.unitCostMinor,
              supplierTaxRuleCode: l.supplierTaxRuleCode,
              supplierPriceIncludesTax: l.supplierPriceIncludesTax,
              markup: l.markup ?? Prisma.DbNull,
              discount: l.discount ?? Prisma.DbNull,
              unitDays: l.unitDays,
              propertyStateCode: l.propertyStateCode,
            })),
          },
        },
        select: { versionNo: true },
      });
      await this.bump(tx, p.organizationId, id, expectedVersion);
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "QUOTATION_REVISED",
        entityType: "Quotation",
        entityId: id,
        after: {
          versionNo: created.versionNo,
          copiedFromVersionNo: newest.versionNo,
          lineCount: newest.lines.length,
        } as Prisma.InputJsonObject,
      });
    });
    return this.detailById(p, id);
  }

  // ---- helpers ------------------------------------------------------------------------------------

  private pricingDeps() {
    return { resolver: this.resolver, settings: this.settings };
  }

  /** Lock order: enquiry (FOR SHARE), customer (FOR SHARE), itinerary (FOR UPDATE). Archive guards. */
  private async lockChain(tx: Tx, p: Principal, cur: QuotationCoreRow): Promise<void> {
    const enq = await lockEnquiryState(tx, p.organizationId, cur.enquiryId, false);
    if (enquiryClosed(enq)) {
      throw quotationRule(
        "enquiry_archived",
        "Restore the enquiry and its customer before changing its quotation",
      );
    }
    const it = await lockItinerary(tx, p.organizationId, cur.itineraryId);
    if (it.archivedAt !== null) {
      throw quotationRule(
        "itinerary_archived",
        "Restore the itinerary before changing its quotation",
      );
    }
  }

  private async newestVersion(
    tx: Tx,
    organizationId: string,
    quotationId: string,
  ): Promise<VersionRow> {
    return tx.quotationVersion.findFirstOrThrow({
      where: { quotationId, organizationId },
      orderBy: { versionNo: "desc" },
      include: { lines: { orderBy: QUOTATION_LINES_ORDER } },
    });
  }

  /** Replaces the lines of a DRAFT version (the database refuses this for any other state). */
  private async writeLines(
    tx: Tx,
    organizationId: string,
    versionId: string,
    lines: PricedLineInput[],
  ): Promise<void> {
    await tx.quotationLine.deleteMany({ where: { versionId, organizationId } });
    await tx.quotationLine.createMany({
      data: lines.map((l) => ({
        id: l.id,
        organizationId,
        versionId,
        sortOrder: l.sortOrder,
        category: l.category,
        description: l.description,
        quantity: l.quantity,
        costCurrency: l.costCurrency,
        unitCostMinor: l.unitCostMinor,
        supplierTaxRuleCode: l.supplierTaxRuleCode,
        supplierPriceIncludesTax: l.supplierPriceIncludesTax,
        markup: toJsonInput(l.markup),
        discount: l.discount === null ? Prisma.DbNull : toJsonInput(l.discount),
        unitDays: l.unitDays,
        propertyStateCode: l.propertyStateCode,
      })),
    });
  }

  /** Optimistic bump of the quotation counter (409 when another write got there first). */
  private async bump(
    tx: Tx,
    organizationId: string,
    id: string,
    expectedVersion: number,
  ): Promise<void> {
    const res = await tx.quotation.updateMany({
      where: { id, organizationId, version: expectedVersion },
      data: { version: { increment: 1 } },
    });
    if (res.count === 0) throw new VersionConflictException(String(expectedVersion));
  }

  /** The detail after a write, for a caller who has just acted on the record (no view re-check). */
  private async detailById(p: Principal, id: string): Promise<QuotationDetail> {
    const q = await this.prisma.quotation.findFirstOrThrow({
      where: { id, organizationId: p.organizationId },
      include: QUOTATION_CORE_INCLUDE,
    });
    return this.toDetail(p, q);
  }

  private async toDetail(p: Principal, q: QuotationCoreRow): Promise<QuotationDetail> {
    const versions = await this.prisma.quotationVersion.findMany({
      where: { quotationId: q.id, organizationId: p.organizationId },
      select: { versionNo: true, state: true, createdAt: true, finalizedAt: true },
      orderBy: { versionNo: "asc" },
    });
    const newest = await this.prisma.quotationVersion.findFirstOrThrow({
      where: { quotationId: q.id, organizationId: p.organizationId },
      orderBy: { versionNo: "desc" },
      include: { lines: { orderBy: QUOTATION_LINES_ORDER } },
    });
    const allowed = await this.allowedActions(p, q, newest.state, newest.finalizedById);
    const sharing = await this.documents.sharingOf(p, q);
    return detailOf({
      q,
      versions,
      newest,
      audience: isCostingAudience(p) ? "COSTING" : "SALES",
      allowedActions: allowed,
      version: q.version,
      sharing,
      conversion: await this.conversionOf(p, q, sharing),
    });
  }

  /**
   * Booking conversion of the quotation (BOOK-001, D-078): the live booking, else the newest cancelled one.
   * canConvert needs the latest APPROVED version to be unexpired and not yet booked, no live booking, an
   * unarchived enquiry and customer, bookings.create record scope and the customer visible to the caller.
   * The booking reference is shown only to callers holding bookings.view (any scope).
   */
  private async conversionOf(
    p: Principal,
    q: QuotationCoreRow,
    sharing: QuotationDetail["sharing"],
  ): Promise<QuotationDetail["conversion"]> {
    const rows = await this.prisma.booking.findMany({
      where: { quotationId: q.id, organizationId: p.organizationId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        number: true,
        status: true,
        quotationVersion: { select: { versionNo: true } },
      },
    });
    const live = rows.find((r) => r.status !== "CANCELLED") ?? null;
    const shown = live ?? rows[0] ?? null;
    let canConvert = false;
    if (
      sharing !== null &&
      !sharing.expired &&
      live === null &&
      !rows.some((r) => r.quotationVersion.versionNo === sharing.versionNo) &&
      q.enquiry.archivedAt === null &&
      q.customer.archivedAt === null &&
      this.access.canAccess(p, "bookings.create", q)
    ) {
      const customer = await this.prisma.customer.findFirst({
        where: { id: q.customerId, organizationId: p.organizationId },
      });
      canConvert =
        customer !== null && (await this.customers.canAccess(p, "customers.view", customer));
    }
    return {
      canConvert,
      // The booking's number and status are booking data: only for callers holding bookings.view.
      booking:
        shown === null || !can(p, "bookings.view")
          ? null
          : {
              id: shown.id,
              number: shown.number,
              status: shown.status,
              versionNo: shown.quotationVersion.versionNo,
            },
    };
  }

  /** Actions the caller may take now, mirroring the checks the endpoints apply. */
  private async allowedActions(
    p: Principal,
    q: QuotationCoreRow,
    state: QuotationState,
    finalizedById: string | null,
  ): Promise<QuotationDetail["allowedActions"]> {
    const canEdit = this.access.canAccess(p, "quotations.edit", q);
    const canApprove = this.access.canAccess(p, "quotations.approve", q);
    const closed =
      q.enquiry.archivedAt !== null ||
      q.customer.archivedAt !== null ||
      q.itinerary.archivedAt !== null;
    const out: QuotationDetail["allowedActions"] = [];
    if (state === "DRAFT") {
      if (canEdit) out.push("edit_content");
      if (canEdit && !closed && isCostingAudience(p)) out.push("price");
      if (canEdit && !closed) out.push("finalize");
    } else {
      if (canEdit && !closed) out.push("revise");
    }
    if (state === "PENDING_APPROVAL" && canApprove) {
      // QUO-003 (D-088): the same predicate as the approve guard; reject is never withheld here.
      const settings = await this.settings.load(p.organizationId);
      const self = selfApprovalForbidden({
        forbidSelfApproval: settings.forbidSelfApproval,
        callerIsOwner: p.isOwner,
        callerEmployeeId: p.employeeId,
        finalizedById,
      });
      if (!self) out.push("approve");
      out.push("reject");
    }
    return out;
  }

  private auditBase(p: Principal, meta: CrmMeta) {
    return {
      organizationId: p.organizationId,
      actorUserId: p.userId,
      actorIp: meta.ip,
      requestId: meta.requestId,
    };
  }
}
