/**
 * Draft invoices and credit notes (FIN-004-BE, D-092). Every route: `sensitive.customer_payments` first (403), then
 * the booking inside the caller's finance scope (identical 404 for missing, foreign and out-of-scope). Mutations run
 * in one transaction under the booking row lock (issue) or the booking then the invoice row lock (credit notes),
 * and write their audit row in the same transaction. Numbers come from the gapless counters; amounts are bigint
 * paise copied from the stored quotation pricing, never re-priced.
 *
 * Known gap: a DEEMED_VALUE tax line taxes less than the line value; the invoice carries the engine's tax amounts
 * exactly, but the tax summary's taxable value is the line value (open item for the CA, FINANCIAL §9).
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { invoiceListQuerySchema, invoiceListResultSchema } from "@ghar/contracts";
import {
  type CreditNote,
  type InvoiceDetail,
  type IssueCreditNoteRequest,
  type IssueInvoiceRequest,
  type PermissionKey,
  documentNumber,
  financialYearOf,
} from "@ghar/contracts";
import type { z } from "zod";
import { hasSensitive, type Principal } from "../access/access-core";
import { IdempotencyConflictException, PermissionDeniedException } from "../access/exceptions";
import { BookingAccessService } from "../bookings/booking-access.service";
import { lockBooking } from "../bookings/booking-lock";
import { AuditService } from "../audit/audit.service";
import { type CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { QuotationPdfRenderer } from "../quotations/quotation-pdf-renderer";
import { kolkataToday } from "../quotations/quotation-lock";
import { decodeStoredEngine } from "../quotations/quotation-pricing";
import { toJsonInput } from "../quotations/quotation-json";
import {
  allocateDocumentSeq,
  invoiceRule,
  isInvoiceKeyViolation,
  lockInvoice,
} from "./invoice-lock";
import {
  type CreditLineAmounts,
  type InvoiceLineAmounts,
  type TaxPart,
  creditLinesOf,
  creditNoteIsDraft,
  creditNoteRequestHash,
  creditedPartsByLine,
  invoiceRequestHash,
  remainingPartsOf,
  shareParts,
  sumOf,
} from "./invoice-rules";
import {
  creditNoteHtml,
  DOCUMENT_HEADER_TEMPLATE,
  documentFileName,
  documentFooter,
  invoiceHtml,
} from "./invoice-template";
import {
  type BuyerSnapshot,
  type SellerSnapshot,
  type StoredInvoice,
  creditedOf,
  dayOf,
  invoiceDetailView,
  invoiceSummaryView,
} from "./invoice-views";

const SENSITIVE = "sensitive.customer_payments" as const;

/** The booking fields the invoice routes need: scope fields and the state. */
const BOOKING_SCOPE_SELECT = {
  id: true,
  organizationId: true,
  ownerId: true,
  createdById: true,
  departmentId: true,
  status: true,
} as const;

type ScopedBooking = Prisma.BookingGetPayload<{ select: typeof BOOKING_SCOPE_SELECT }>;

/** A full invoice as the views read it (lines, notes with their lines, names, booking number). */
const DETAIL_INCLUDE = {
  booking: { select: { id: true, number: true } },
  issuedBy: { select: { id: true, name: true } },
  lines: { orderBy: { lineNo: "asc" as const } },
  creditNotes: {
    orderBy: [
      { issuedAt: "asc" as const },
      { id: "asc" as const },
    ] as Prisma.CreditNoteOrderByWithRelationInput[],
    include: {
      issuedBy: { select: { id: true, name: true } },
      lines: { orderBy: { lineNo: "asc" as const } },
    },
  },
} satisfies Prisma.InvoiceInclude;

/** The list row: the summary needs the booking number and the note totals only. */
const SUMMARY_SELECT = {
  id: true,
  number: true,
  invoiceDate: true,
  draft: true,
  buyerSnapshot: true,
  taxablePaise: true,
  taxPaise: true,
  totalPaise: true,
  issuedAt: true,
  booking: { select: { id: true, number: true } },
  creditNotes: { select: { totalPaise: true } },
} as const;

const dateOf = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);

function assertSensitive(p: Principal): void {
  if (!hasSensitive(p, SENSITIVE)) throw new PermissionDeniedException(SENSITIVE);
}

/** Stored tax lines (amounts as strings) as bigint parts. */
function taxPartsOf(json: unknown): TaxPart[] {
  return (json as { component: string; rateBps: number; amountPaise: string }[]).map((t) => ({
    component: t.component,
    rateBps: t.rateBps,
    amountPaise: BigInt(t.amountPaise),
  }));
}

/** The invoice's lines and notes as the rules read them. */
function amountsOf(row: {
  lines: { id: string; taxablePaise: bigint; tax: unknown }[];
  creditNotes: { lines: { invoiceLineId: string; taxablePaise: bigint; tax: unknown }[] }[];
}): { lines: InvoiceLineAmounts[]; notes: CreditLineAmounts[][] } {
  return {
    lines: row.lines.map((l) => ({
      id: l.id,
      taxablePaise: l.taxablePaise,
      tax: taxPartsOf(l.tax),
    })),
    notes: row.creditNotes.map((n) =>
      n.lines.map((c) => ({
        invoiceLineId: c.invoiceLineId,
        taxablePaise: c.taxablePaise,
        tax: taxPartsOf(c.tax),
      })),
    ),
  };
}

/** SAC of a rule code: the SAC of the customer rule with that code (null when the rule has none). */
function sacByCode(
  rules: readonly { id: string; code: string; side: string }[],
  rows: readonly { id: string; sac: string | null }[],
): Map<string, string | null> {
  const sacOfId = new Map(rows.map((r) => [r.id, r.sac]));
  const out = new Map<string, string | null>();
  for (const r of rules) {
    if (r.side !== "CUSTOMER" || out.has(r.code)) continue;
    out.set(r.code, sacOfId.get(r.id) ?? null);
  }
  return out;
}

@Injectable()
export class InvoicesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BookingAccessService) private readonly access: BookingAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(QuotationPdfRenderer) private readonly renderer: QuotationPdfRenderer,
  ) {}

  // ---- reads -------------------------------------------------------------------------------------

  /** Invoices in the caller's booking finance scope, newest first. The status filter applies after the derived balance. */
  async list(
    p: Principal,
    q: z.output<typeof invoiceListQuerySchema>,
  ): Promise<z.output<typeof invoiceListResultSchema>> {
    assertSensitive(p);
    const scope = await this.access.listWhere(p, "finance.view");
    const rows = await this.prisma.invoice.findMany({
      where: {
        organizationId: p.organizationId,
        ...(q.bookingId === undefined ? {} : { bookingId: q.bookingId }),
        booking: { is: scope },
      },
      orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
      select: SUMMARY_SELECT,
    });
    const views = rows.map((r) => invoiceSummaryView(r, creditedOf(r.creditNotes)));
    const filtered = q.status === undefined ? views : views.filter((v) => v.status === q.status);
    const start = (q.page - 1) * q.pageSize;
    return {
      items: filtered.slice(start, start + q.pageSize),
      page: q.page,
      pageSize: q.pageSize,
      total: filtered.length,
    };
  }

  async detail(p: Principal, id: string): Promise<InvoiceDetail> {
    assertSensitive(p);
    const b = await this.invoiceScope(p, "finance.view", id);
    return this.detailOf(p, id, b);
  }

  /** The invoice PDF, rendered from the stored rows only. Not audited (no read audit for invoices). */
  async invoicePdf(p: Principal, id: string): Promise<{ content: Buffer; filename: string }> {
    assertSensitive(p);
    await this.invoiceScope(p, "finance.view", id);
    const view = invoiceDetailView(await this.loadInvoice(p.organizationId, id), false);
    const content = await this.renderer.render({
      html: invoiceHtml(view),
      headerTemplate: DOCUMENT_HEADER_TEMPLATE,
      footerTemplate: documentFooter(view.number, view.documentTitle),
    });
    return { content, filename: documentFileName("invoice", view.number) };
  }

  /** The credit note PDF: the original invoice number, the reason and the credited lines. */
  async creditNotePdf(
    p: Principal,
    noteId: string,
  ): Promise<{ content: Buffer; filename: string }> {
    assertSensitive(p);
    const note = await this.prisma.creditNote.findFirst({
      where: { id: noteId, organizationId: p.organizationId },
      select: { invoiceId: true },
    });
    if (!note) throw new NotFoundException();
    await this.invoiceScope(p, "finance.view", note.invoiceId);
    const invoice = invoiceDetailView(
      await this.loadInvoice(p.organizationId, note.invoiceId),
      false,
    );
    const n = invoice.creditNotes.find((c: CreditNote) => c.id === noteId);
    if (!n) throw new NotFoundException();
    const content = await this.renderer.render({
      html: creditNoteHtml(invoice, n),
      headerTemplate: DOCUMENT_HEADER_TEMPLATE,
      footerTemplate: documentFooter(
        n.number,
        creditNoteIsDraft(n.number) ? "Draft credit note" : "Credit note",
      ),
    });
    return { content, filename: documentFileName("credit-note", n.number) };
  }

  // ---- writes ------------------------------------------------------------------------------------

  /** Issues the invoice of a booking. `created` is false for an idempotent replay (the same key and body). */
  async issue(
    p: Principal,
    bookingId: string,
    body: IssueInvoiceRequest,
    meta: CrmMeta,
  ): Promise<{ invoice: InvoiceDetail; created: boolean }> {
    assertSensitive(p);
    const b = await this.bookingFor(p, "finance.create", bookingId);
    const out = await this.prisma
      .$transaction((tx) => this.issueInTx(tx, p, b, body, meta))
      .catch(async (e: unknown) => {
        if (!isInvoiceKeyViolation(e)) throw e;
        // Race backstop: the booking lock serialises issues, so this only maps a lost race to the replay.
        return this.replayIssue(p, b, body);
      });
    return { invoice: await this.detailOf(p, out.id, b), created: out.created };
  }

  /** Credits an invoice: FULL the remaining balance, PARTIAL an amount (GST included). */
  async creditNote(
    p: Principal,
    invoiceId: string,
    body: IssueCreditNoteRequest,
    meta: CrmMeta,
  ): Promise<{ invoice: InvoiceDetail; created: boolean }> {
    assertSensitive(p);
    const b = await this.invoiceScope(p, "finance.approve", invoiceId);
    const out = await this.prisma
      .$transaction((tx) => this.creditInTx(tx, p, b.id, invoiceId, body, meta))
      .catch(async (e: unknown) => {
        if (!isInvoiceKeyViolation(e)) throw e;
        return this.replayCredit(p, invoiceId, body);
      });
    return { invoice: await this.detailOf(p, invoiceId, b), created: out.created };
  }

  // ---- transactions ------------------------------------------------------------------------------

  private async issueInTx(
    tx: Tx,
    p: Principal,
    b: ScopedBooking,
    body: IssueInvoiceRequest,
    meta: CrmMeta,
  ): Promise<{ id: string; created: boolean }> {
    const org = p.organizationId;
    const now = new Date();
    const hash = invoiceRequestHash(b.id, body);
    const lock = await lockBooking(tx, org, b.id);
    const existing = await tx.invoice.findFirst({
      where: { organizationId: org, idempotencyKey: body.idempotencyKey },
      select: { id: true, bookingId: true, requestHash: true },
    });
    if (existing) {
      if (existing.bookingId === b.id && existing.requestHash === hash)
        return { id: existing.id, created: false };
      throw new IdempotencyConflictException();
    }
    // A booking is invoiceable once confirmed: CONFIRMED, IN_PROGRESS or COMPLETED. PENDING_CONFIRMATION and
    // CANCELLED are refused (422 booking_not_confirmed).
    if (
      lock.status !== "CONFIRMED" &&
      lock.status !== "IN_PROGRESS" &&
      lock.status !== "COMPLETED"
    ) {
      throw invoiceRule(
        "booking_not_confirmed",
        "Only a confirmed or completed booking is invoiced",
      );
    }
    // One invoice per booking until it is fully credited (checked under the booking lock).
    const earlier = await tx.invoice.findMany({
      where: { organizationId: org, bookingId: b.id },
      select: { totalPaise: true, creditNotes: { select: { totalPaise: true } } },
    });
    if (earlier.some((i) => creditedOf(i.creditNotes) < i.totalPaise)) {
      throw invoiceRule(
        "invoice_exists",
        "This booking already has an invoice that is not fully credited",
      );
    }

    const booking = await tx.booking.findFirstOrThrow({
      where: { id: b.id, organizationId: org },
      select: {
        quotationVersionId: true,
        totalPaise: true,
        customer: { select: { displayName: true, type: true, gstin: true, stateCode: true } },
      },
    });
    const version = await tx.quotationVersion.findFirst({
      where: { id: booking.quotationVersionId, organizationId: org },
      select: { engineResult: true },
    });
    if (!version || version.engineResult === null) {
      throw invoiceRule("pricing_missing", "The accepted quotation version has no stored pricing");
    }
    const stored = decodeStoredEngine(version.engineResult);

    const today = kolkataToday(now);
    const invoiceDate = body.invoiceDate ?? today;
    if (invoiceDate > today)
      throw invoiceRule("date_in_future", "The invoice date cannot be in the future");

    // The quotation's registration must still be the default one in force on the invoice date.
    const day = dateOf(invoiceDate);
    const reg = await tx.gstRegistration.findFirst({
      where: {
        organizationId: org,
        isDefault: true,
        effectiveFrom: { lte: day },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }],
      },
      orderBy: { effectiveFrom: "desc" },
      include: { addresses: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 } },
    });
    if (!reg || reg.id !== stored.snapshot.gstRegistrationId) {
      throw invoiceRule(
        "registration_changed",
        "The default GST registration on the invoice date is not the one the quotation was priced with",
      );
    }
    if (reg.registrationType !== "REGULAR") {
      throw invoiceRule(
        "registration_not_supported",
        "Only a regular GST registration can issue invoices",
      );
    }
    const address = reg.addresses[0];
    if (reg.gstin === null || !address) {
      throw invoiceRule(
        "seller_details_incomplete",
        "The GST registration needs a GSTIN and an address",
      );
    }

    const customer = booking.customer;
    if (customer.gstin !== null && body.billingAddress === undefined) {
      throw invoiceRule(
        "billing_address_required",
        "A customer with a GSTIN needs a billing address",
      );
    }

    const organization = await tx.organization.findFirstOrThrow({
      where: { id: org },
      select: { legalName: true, tradeName: true },
    });
    const setting = await tx.financialSetting.findUnique({
      where: { organizationId: org },
      select: { productionInvoicingEnabled: true },
    });
    const draft = !(setting?.productionInvoicingEnabled ?? false);

    // Lines: the stored pricing, copied. A line whose parts do not add up is data corruption (500).
    const ruleRows = await tx.taxRule.findMany({
      where: { organizationId: org, id: { in: stored.snapshot.rules.map((r) => r.id) } },
      select: { id: true, sac: true },
    });
    const sacs = sacByCode(stored.snapshot.rules, ruleRows);
    const lines = stored.result.lines.map((l, i) => {
      const taxSum = sumOf(l.customerTax.map((t) => t.amountPaise));
      if (l.totalPaise !== l.sellExTaxPaise + l.customerTaxPaise || taxSum !== l.customerTaxPaise) {
        throw new Error(`stored pricing of line ${l.id} does not add up`);
      }
      const firstCode = l.customerTax[0]?.ruleCode;
      return {
        lineNo: i + 1,
        category: l.category,
        description: l.description,
        sac: firstCode === undefined ? null : (sacs.get(firstCode) ?? null),
        quantity: l.quantity,
        taxablePaise: l.sellExTaxPaise,
        tax: l.customerTax.map((t) => ({
          component: t.component,
          rateBps: t.rateBps,
          amountPaise: t.amountPaise.toString(),
        })),
        taxPaise: l.customerTaxPaise,
        totalPaise: l.totalPaise,
      };
    });
    const taxable = sumOf(lines.map((l) => l.taxablePaise));
    const tax = sumOf(lines.map((l) => l.taxPaise));
    const total = taxable + tax;
    if (total !== stored.result.totals.grandTotalPaise || total !== booking.totalPaise) {
      throw new Error(
        "invoice total differs from the booking total (stored pricing is inconsistent)",
      );
    }

    const fy = financialYearOf(invoiceDate);
    const seq = await allocateDocumentSeq(tx, org, "INVOICE", draft, fy);
    const number = documentNumber("INVOICE", draft, fy, seq);

    const seller: SellerSnapshot = {
      legalName: organization.legalName,
      tradeName: organization.tradeName,
      gstin: reg.gstin,
      stateCode: reg.stateCode,
      address: {
        line1: address.line1,
        line2: address.line2,
        city: address.city,
        pincode: address.pincode,
      },
    };
    const billing = body.billingAddress;
    const buyer: BuyerSnapshot = {
      name: customer.displayName,
      customerType: customer.type,
      gstin: customer.gstin,
      stateCode: customer.stateCode,
      billingAddress:
        billing === undefined
          ? null
          : {
              line1: billing.line1,
              line2: billing.line2 ?? null,
              city: billing.city,
              pincode: billing.pincode,
              stateCode: billing.stateCode ?? null,
            },
    };
    const row = await tx.invoice.create({
      data: {
        organizationId: org,
        bookingId: b.id,
        quotationVersionId: booking.quotationVersionId,
        number,
        fy,
        invoiceDate: day,
        draft,
        estimate: stored.estimate,
        supplyModel: stored.snapshot.supplyModel,
        placeOfSupplyStateCode:
          stored.snapshot.customerStateCode ?? stored.snapshot.agencyStateCode,
        sellerSnapshot: toJsonInput(seller) as Prisma.InputJsonObject,
        buyerSnapshot: toJsonInput(buyer) as Prisma.InputJsonObject,
        taxablePaise: taxable,
        taxPaise: tax,
        totalPaise: total,
        idempotencyKey: body.idempotencyKey,
        requestHash: hash,
        issuedById: p.employeeId,
        issuedAt: now,
      },
      select: { id: true },
    });
    await tx.invoiceLine.createMany({
      data: lines.map((l) => ({
        organizationId: org,
        invoiceId: row.id,
        lineNo: l.lineNo,
        category: l.category,
        description: l.description,
        sac: l.sac,
        quantity: l.quantity,
        taxablePaise: l.taxablePaise,
        tax: l.tax as unknown as Prisma.InputJsonArray,
        taxPaise: l.taxPaise,
        totalPaise: l.totalPaise,
      })),
    });
    await this.audit.record(tx, {
      organizationId: org,
      actorUserId: p.userId,
      actorIp: meta.ip,
      requestId: meta.requestId,
      action: "INVOICE_ISSUED",
      entityType: "Invoice",
      entityId: row.id,
      after: {
        bookingId: b.id,
        number,
        totalPaise: total.toString(),
        draft,
      } as Prisma.InputJsonObject,
    });
    return { id: row.id, created: true };
  }

  private async replayIssue(
    p: Principal,
    b: ScopedBooking,
    body: IssueInvoiceRequest,
  ): Promise<{ id: string; created: boolean }> {
    const existing = await this.prisma.invoice.findFirst({
      where: { organizationId: p.organizationId, idempotencyKey: body.idempotencyKey },
      select: { id: true, bookingId: true, requestHash: true },
    });
    if (
      existing &&
      existing.bookingId === b.id &&
      existing.requestHash === invoiceRequestHash(b.id, body)
    ) {
      return { id: existing.id, created: false };
    }
    throw new IdempotencyConflictException();
  }

  private async creditInTx(
    tx: Tx,
    p: Principal,
    bookingId: string,
    invoiceId: string,
    body: IssueCreditNoteRequest,
    meta: CrmMeta,
  ): Promise<{ id: string; created: boolean }> {
    const org = p.organizationId;
    const now = new Date();
    const hash = creditNoteRequestHash(invoiceId, body);
    await lockBooking(tx, org, bookingId);
    await lockInvoice(tx, org, invoiceId);
    const existing = await tx.creditNote.findFirst({
      where: { organizationId: org, idempotencyKey: body.idempotencyKey },
      select: { invoiceId: true, requestHash: true },
    });
    if (existing) {
      if (existing.invoiceId === invoiceId && existing.requestHash === hash)
        return { id: invoiceId, created: false };
      throw new IdempotencyConflictException();
    }
    const row = await tx.invoice.findFirstOrThrow({
      where: { id: invoiceId, organizationId: org },
      include: {
        lines: { orderBy: { lineNo: "asc" } },
        creditNotes: { include: { lines: true } },
      },
    });
    const balance = row.totalPaise - creditedOf(row.creditNotes);
    if (balance <= 0n) throw invoiceRule("invoice_fully_credited", "The invoice is fully credited");

    const today = kolkataToday(now);
    const noteDate = body.noteDate ?? today;
    if (noteDate > today)
      throw invoiceRule("date_in_future", "The credit note date cannot be in the future");
    if (noteDate < dayOf(row.invoiceDate)) {
      throw invoiceRule(
        "date_before_invoice",
        "The credit note date cannot be before the invoice date",
      );
    }
    const amount = body.amountPaise === undefined ? balance : BigInt(body.amountPaise);
    if (amount > balance) {
      throw invoiceRule("exceeds_invoice_balance", "The amount exceeds the balance of the invoice");
    }

    const { lines, notes } = amountsOf(row);
    const remaining = remainingPartsOf(lines, creditedPartsByLine(lines, notes));
    const creditLines = creditLinesOf(lines, shareParts(body.kind, amount, remaining));
    const taxable = sumOf(creditLines.map((c) => c.taxablePaise));
    const tax = sumOf(creditLines.map((c) => c.taxPaise));
    if (taxable + tax !== amount)
      throw new Error("credit note split does not add up to the amount");

    const setting = await tx.financialSetting.findUnique({
      where: { organizationId: org },
      select: { productionInvoicingEnabled: true },
    });
    const draft = row.draft || !(setting?.productionInvoicingEnabled ?? false);
    const fy = financialYearOf(noteDate);
    const seq = await allocateDocumentSeq(tx, org, "CREDIT_NOTE", draft, fy);
    const number = documentNumber("CREDIT_NOTE", draft, fy, seq);

    const note = await tx.creditNote.create({
      data: {
        organizationId: org,
        invoiceId,
        number,
        fy,
        noteDate: dateOf(noteDate),
        kind: body.kind,
        reason: body.reason,
        taxablePaise: taxable,
        taxPaise: tax,
        totalPaise: amount,
        idempotencyKey: body.idempotencyKey,
        requestHash: hash,
        issuedById: p.employeeId,
        issuedAt: now,
      },
      select: { id: true },
    });
    const byId = new Map(row.lines.map((l) => [l.id, l]));
    await tx.creditNoteLine.createMany({
      data: creditLines.map((c) => {
        const src = byId.get(c.invoiceLineId);
        if (!src) throw new Error("credit line refers to an unknown invoice line");
        return {
          organizationId: org,
          creditNoteId: note.id,
          invoiceLineId: c.invoiceLineId,
          lineNo: src.lineNo,
          category: src.category,
          description: src.description,
          sac: src.sac,
          quantity: src.quantity,
          taxablePaise: c.taxablePaise,
          tax: c.tax.map((t) => ({
            component: t.component,
            rateBps: t.rateBps,
            amountPaise: t.amountPaise.toString(),
          })) as unknown as Prisma.InputJsonArray,
          taxPaise: c.taxPaise,
          totalPaise: c.totalPaise,
        };
      }),
    });
    await this.audit.record(tx, {
      organizationId: org,
      actorUserId: p.userId,
      actorIp: meta.ip,
      requestId: meta.requestId,
      action: "CREDIT_NOTE_ISSUED",
      entityType: "CreditNote",
      entityId: note.id,
      reason: body.reason,
      after: {
        invoiceId,
        number,
        invoiceNumber: row.number,
        kind: body.kind,
        totalPaise: amount.toString(),
      } as Prisma.InputJsonObject,
    });
    return { id: invoiceId, created: true };
  }

  private async replayCredit(
    p: Principal,
    invoiceId: string,
    body: IssueCreditNoteRequest,
  ): Promise<{ id: string; created: boolean }> {
    const existing = await this.prisma.creditNote.findFirst({
      where: { organizationId: p.organizationId, idempotencyKey: body.idempotencyKey },
      select: { invoiceId: true, requestHash: true },
    });
    if (
      existing &&
      existing.invoiceId === invoiceId &&
      existing.requestHash === creditNoteRequestHash(invoiceId, body)
    ) {
      return { id: invoiceId, created: false };
    }
    throw new IdempotencyConflictException();
  }

  // ---- helpers -----------------------------------------------------------------------------------

  /** Loads the booking in the organisation and the caller's `key` scope (identical 404 otherwise). */
  private async bookingFor(p: Principal, key: PermissionKey, id: string): Promise<ScopedBooking> {
    const b = await this.prisma.booking.findFirst({
      where: { id, organizationId: p.organizationId },
      select: BOOKING_SCOPE_SELECT,
    });
    if (!b || !(await this.access.canAccess(p, key, b))) throw new NotFoundException();
    return b;
  }

  /** The invoice's booking inside the caller's `key` scope. The invoice is loaded first (404 if missing). */
  private async invoiceScope(
    p: Principal,
    key: PermissionKey,
    invoiceId: string,
  ): Promise<ScopedBooking> {
    const inv = await this.prisma.invoice.findFirst({
      where: { id: invoiceId, organizationId: p.organizationId },
      select: { bookingId: true },
    });
    if (!inv) throw new NotFoundException();
    return this.bookingFor(p, key, inv.bookingId);
  }

  private async loadInvoice(organizationId: string, id: string): Promise<StoredInvoice> {
    const row = await this.prisma.invoice.findFirst({
      where: { id, organizationId },
      include: DETAIL_INCLUDE,
    });
    if (!row) throw new NotFoundException();
    return row as unknown as StoredInvoice;
  }

  private async detailOf(p: Principal, id: string, b: ScopedBooking): Promise<InvoiceDetail> {
    const row = await this.loadInvoice(p.organizationId, id);
    return invoiceDetailView(row, await this.access.canAccess(p, "finance.approve", b));
  }
}
