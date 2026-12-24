/**
 * FIN-005-BE accountant exports (D-093; FINANCIAL_AND_GST_RULES §7). Four CSV registers by calendar date range.
 * Every register: the caller's `finance.export` key first (controller), then the register's sensitive key
 * (403 naming it), then the rows, bounded by the caller's finance.view AND finance.export record scope: the
 * booking for sales and receipts (D-079), the bill for purchases and supplier payments (D-091). Nothing is written
 * above EXPORT_MAX_ROWS (422 export_too_large). Each export writes one FINANCE_EXPORTED audit row (register, range,
 * row count; never row data) in the same request.
 *
 * Date rules: invoices by invoice date and credit notes by note date (DATE columns); receipts by the day the
 * money became RECEIVED (`receivedOn`), refunds by `returnedOn`; reversals and supplier payment reversals by
 * their recording instant in Asia/Kolkata (the table has no other date); purchases by bill date; supplier
 * payments by `paidOn`. The range is inclusive on both ends.
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  EXPORT_MAX_ROWS,
  FINANCE_EXPORT_SENSITIVE_KEY,
  type FinanceExportQuery,
  type FinanceRegister,
  billSettlement,
} from "@ghar/contracts";
import { withinExportLimit } from "../crm-management/crm-exports";
import { hasSensitive, type Principal } from "../access/access-core";
import { PermissionDeniedException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import { type CrmMeta } from "../crm/crm-common";
import { BookingAccessService } from "../bookings/booking-access.service";
import { PrismaService } from "../db/prisma.service";
import { billScopeWhere } from "../supplier-bills/supplier-bill-scope";
import { istDateOf } from "../tasks/task-due";
import {
  type KeyedRow,
  type PurchaseBillEntry,
  type ReceiptEntry,
  type SalesDocument,
  type SupplierPaymentEntry,
  type TcsEntry,
  purchaseRow,
  receiptRow,
  registerCsv,
  salesRow,
  supplierPaymentRow,
  tcsRow,
} from "./finance-export-rows";

/** A finished register: the CSV text and the number of data rows (the audit row count). */
export interface FinanceExportResult {
  csv: string;
  rowCount: number;
}

/** Calendar dates of a DATE column, inclusive on both ends. */
const dateRange = (q: FinanceExportQuery) => ({
  gte: new Date(`${q.from}T00:00:00.000Z`),
  lte: new Date(`${q.to}T00:00:00.000Z`),
});

/** The day after an ISO calendar date. */
const nextDay = (iso: string): string =>
  new Date(Date.parse(`${iso}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);

/** Instants recorded on the calendar days of the range in Asia/Kolkata (UTC+05:30, no daylight saving). */
const istInstantRange = (q: FinanceExportQuery) => ({
  gte: new Date(`${q.from}T00:00:00+05:30`),
  lt: new Date(`${nextDay(q.to)}T00:00:00+05:30`),
});

/** YYYY-MM-DD of a DATE column (stored at UTC midnight). */
const dayOf = (d: Date): string => d.toISOString().slice(0, 10);

const INVOICE_EXPORT_SELECT = {
  id: true,
  number: true,
  invoiceDate: true,
  draft: true,
  placeOfSupplyStateCode: true,
  buyerSnapshot: true,
  taxablePaise: true,
  totalPaise: true,
  booking: { select: { number: true } },
  lines: { select: { tax: true } },
} as const;

const CREDIT_NOTE_EXPORT_SELECT = {
  id: true,
  number: true,
  noteDate: true,
  taxablePaise: true,
  totalPaise: true,
  lines: { select: { tax: true } },
  invoice: {
    select: {
      number: true,
      draft: true,
      placeOfSupplyStateCode: true,
      buyerSnapshot: true,
      booking: { select: { number: true } },
    },
  },
} as const;

const PAYMENT_RECEIPT_SELECT = {
  id: true,
  receiptNumber: true,
  receivedOn: true,
  amountPaise: true,
  method: true,
  reference: true,
  booking: { select: { number: true, customer: { select: { displayName: true } } } },
} as const;

const RETURN_RECEIPT_SELECT = {
  id: true,
  kind: true,
  amountPaise: true,
  method: true,
  reference: true,
  returnedOn: true,
  recordedAt: true,
  payment: { select: { receiptNumber: true, method: true, reference: true } },
  booking: { select: { number: true, customer: { select: { displayName: true } } } },
} as const;

/** A TCS-bearing payment (FIN-007): its frozen TCS columns and the booking and customer names. */
const TCS_PAYMENT_SELECT = {
  id: true,
  receiptNumber: true,
  receivedOn: true,
  tcsStatus: true,
  tcsRuleCode: true,
  tcsRateBps: true,
  tcsBasePaise: true,
  tcsPaise: true,
  tcsEstimate: true,
  booking: { select: { number: true, customer: { select: { displayName: true } } } },
} as const;

const BILL_EXPORT_SELECT = {
  id: true,
  billNo: true,
  billDate: true,
  dueDate: true,
  currency: true,
  amountMinor: true,
  gstMinor: true,
  itcEligible: true,
  cancelledAt: true,
  supplier: { select: { name: true, category: true } },
  booking: { select: { number: true } },
  payments: {
    select: { amountMinor: true, tdsMinor: true, reversal: { select: { id: true } } },
  },
} as const;

const PAYMENT_EXPORT_SELECT = {
  id: true,
  amountMinor: true,
  tdsMinor: true,
  inrPaise: true,
  paidOn: true,
  method: true,
  reference: true,
  bill: { select: { billNo: true, currency: true, supplier: { select: { name: true } } } },
} as const;

const REVERSAL_EXPORT_SELECT = {
  id: true,
  reversedAt: true,
  payment: { select: PAYMENT_EXPORT_SELECT },
} as const;

type BuyerJson = { name: string; gstin: string | null; stateCode: string | null };

/** The registers' sensitive key check (403 naming the key); the finance.export key is checked by the guard. */
function assertSensitive(p: Principal, register: FinanceRegister): void {
  const key = FINANCE_EXPORT_SENSITIVE_KEY[register];
  if (!hasSensitive(p, key)) throw new PermissionDeniedException(key);
}

@Injectable()
export class FinanceExportsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BookingAccessService) private readonly access: BookingAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Sales: every invoice of the range and every credit note of the range (drafts included, notes negative). */
  async salesRegister(
    p: Principal,
    q: FinanceExportQuery,
    meta: CrmMeta,
  ): Promise<FinanceExportResult> {
    assertSensitive(p, "sales-register");
    const salesScope = {
      AND: [
        await this.access.listWhere(p, "finance.view"),
        await this.access.listWhere(p, "finance.export"),
      ],
    };
    const invoices = await this.prisma.invoice.findMany({
      where: {
        organizationId: p.organizationId,
        invoiceDate: dateRange(q),
        booking: { is: salesScope },
      },
      select: INVOICE_EXPORT_SELECT,
      orderBy: [{ invoiceDate: "asc" }, { number: "asc" }, { id: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
    });
    const notes = await this.prisma.creditNote.findMany({
      where: {
        organizationId: p.organizationId,
        noteDate: dateRange(q),
        invoice: { is: { booking: { is: salesScope } } },
      },
      select: CREDIT_NOTE_EXPORT_SELECT,
      orderBy: [{ noteDate: "asc" }, { number: "asc" }, { id: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
    });
    const docs: SalesDocument[] = [
      ...invoices.map((i) => ({
        kind: "INVOICE" as const,
        id: i.id,
        number: i.number,
        date: dayOf(i.invoiceDate),
        draft: i.draft,
        originalInvoice: null,
        bookingNumber: i.booking.number,
        buyer: i.buyerSnapshot as unknown as BuyerJson,
        placeOfSupply: i.placeOfSupplyStateCode,
        taxablePaise: i.taxablePaise,
        totalPaise: i.totalPaise,
        lines: i.lines,
      })),
      ...notes.map((n) => ({
        kind: "CREDIT_NOTE" as const,
        id: n.id,
        number: n.number,
        date: dayOf(n.noteDate),
        draft: n.invoice.draft,
        originalInvoice: n.invoice.number,
        bookingNumber: n.invoice.booking.number,
        buyer: n.invoice.buyerSnapshot as unknown as BuyerJson,
        placeOfSupply: n.invoice.placeOfSupplyStateCode,
        taxablePaise: n.taxablePaise,
        totalPaise: n.totalPaise,
        lines: n.lines,
      })),
    ];
    const rows = withinExportLimit(docs).map(salesRow);
    return this.finish(p, meta, "sales-register", q, rows);
  }

  /** Receipts: RECEIVED payments by receipt date, refunds by their date, reversals by their recording day. */
  async receiptsRegister(
    p: Principal,
    q: FinanceExportQuery,
    meta: CrmMeta,
  ): Promise<FinanceExportResult> {
    assertSensitive(p, "receipts-register");
    const receiptScope = {
      AND: [
        await this.access.listWhere(p, "finance.view"),
        await this.access.listWhere(p, "finance.export"),
      ],
    };
    const payments = await this.prisma.customerPayment.findMany({
      where: {
        organizationId: p.organizationId,
        status: "RECEIVED",
        receivedOn: dateRange(q),
        booking: { is: receiptScope },
      },
      select: PAYMENT_RECEIPT_SELECT,
      orderBy: [{ receivedOn: "asc" }, { id: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
    });
    const refunds = await this.prisma.customerPaymentReturn.findMany({
      where: {
        organizationId: p.organizationId,
        kind: "REFUND",
        returnedOn: dateRange(q),
        booking: { is: receiptScope },
      },
      select: RETURN_RECEIPT_SELECT,
      orderBy: [{ returnedOn: "asc" }, { id: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
    });
    const reversals = await this.prisma.customerPaymentReturn.findMany({
      where: {
        organizationId: p.organizationId,
        kind: "REVERSAL",
        recordedAt: istInstantRange(q),
        booking: { is: receiptScope },
      },
      select: RETURN_RECEIPT_SELECT,
      orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
    });
    const entries: ReceiptEntry[] = [
      ...payments.map((r) => ({
        recordType: "RECEIPT" as const,
        id: r.id,
        receiptNumber: r.receiptNumber ?? "",
        date: r.receivedOn === null ? "" : dayOf(r.receivedOn),
        bookingNumber: r.booking.number,
        customerName: r.booking.customer.displayName,
        method: r.method,
        reference: r.reference,
        amountPaise: r.amountPaise,
      })),
      ...refunds.map((r) => ({
        recordType: "REFUND" as const,
        id: r.id,
        receiptNumber: r.payment.receiptNumber ?? "",
        date: r.returnedOn === null ? "" : dayOf(r.returnedOn),
        bookingNumber: r.booking.number,
        customerName: r.booking.customer.displayName,
        method: r.method ?? r.payment.method,
        reference: r.reference,
        amountPaise: r.amountPaise,
      })),
      ...reversals.map((r) => ({
        recordType: "REVERSAL" as const,
        id: r.id,
        receiptNumber: r.payment.receiptNumber ?? "",
        date: istDateOf(r.recordedAt),
        bookingNumber: r.booking.number,
        customerName: r.booking.customer.displayName,
        method: r.payment.method,
        reference: r.payment.reference,
        amountPaise: r.amountPaise,
      })),
    ];
    const rows: KeyedRow[] = withinExportLimit(entries).map(receiptRow);
    return this.finish(p, meta, "receipts-register", q, rows);
  }

  /**
   * TCS register (FIN-007, D-096): RECEIVED payments of TCS bookings received in range (TCS, or TCS_RULE_MISSING
   * with no rate or amount), and their reversals recorded in range as negative rows. Booking scope as receipts.
   */
  async tcsRegister(
    p: Principal,
    q: FinanceExportQuery,
    meta: CrmMeta,
  ): Promise<FinanceExportResult> {
    assertSensitive(p, "tcs-register");
    const receiptScope = {
      AND: [
        await this.access.listWhere(p, "finance.view"),
        await this.access.listWhere(p, "finance.export"),
      ],
    };
    const payments = await this.prisma.customerPayment.findMany({
      where: {
        organizationId: p.organizationId,
        status: "RECEIVED",
        tcsStatus: { not: null },
        receivedOn: dateRange(q),
        booking: { is: receiptScope },
      },
      select: TCS_PAYMENT_SELECT,
      orderBy: [{ receivedOn: "asc" }, { id: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
    });
    const reversals = await this.prisma.customerPaymentReturn.findMany({
      where: {
        organizationId: p.organizationId,
        kind: "REVERSAL",
        recordedAt: istInstantRange(q),
        payment: { is: { tcsStatus: { not: null } } },
        booking: { is: receiptScope },
      },
      select: { id: true, recordedAt: true, payment: { select: TCS_PAYMENT_SELECT } },
      orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
    });
    const entryOf = (
      pay: (typeof payments)[number],
      base: { id: string; recordType: TcsEntry["recordType"]; date: string },
    ): TcsEntry => ({
      recordType: base.recordType,
      id: base.id,
      receiptNumber: pay.receiptNumber ?? "",
      date: base.date,
      bookingNumber: pay.booking.number,
      customerName: pay.booking.customer.displayName,
      basePaise: pay.tcsBasePaise ?? 0n,
      rateBps: pay.tcsRateBps,
      tcsPaise: pay.tcsPaise,
      ruleCode: pay.tcsRuleCode,
      estimate: pay.tcsEstimate,
    });
    const entries: TcsEntry[] = [
      ...payments.map((r) =>
        entryOf(r, {
          id: r.id,
          recordType: r.tcsStatus === "COLLECTED" ? "TCS" : "TCS_RULE_MISSING",
          date: r.receivedOn === null ? "" : dayOf(r.receivedOn),
        }),
      ),
      ...reversals.map((r) =>
        entryOf(r.payment, { id: r.id, recordType: "REVERSAL", date: istDateOf(r.recordedAt) }),
      ),
    ];
    const rows: KeyedRow[] = withinExportLimit(entries).map(tcsRow);
    return this.finish(p, meta, "tcs-register", q, rows);
  }

  /** Purchases: supplier bills of the range (cancelled included), settled and outstanding as of the export. */
  async purchaseRegister(
    p: Principal,
    q: FinanceExportQuery,
    meta: CrmMeta,
  ): Promise<FinanceExportResult> {
    assertSensitive(p, "purchase-register");
    const bills = await this.prisma.supplierBill.findMany({
      where: {
        AND: [
          billScopeWhere(p, "finance.view"),
          billScopeWhere(p, "finance.export"),
          { billDate: dateRange(q) },
        ],
      },
      select: BILL_EXPORT_SELECT,
      orderBy: [{ billDate: "asc" }, { billNo: "asc" }, { id: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
    });
    const entries: PurchaseBillEntry[] = withinExportLimit(bills).map((b) => {
      const state = billSettlement({
        amountMinor: b.amountMinor,
        payments: b.payments.map((x) => ({
          amountMinor: x.amountMinor,
          tdsMinor: x.tdsMinor,
          reversed: x.reversal !== null,
        })),
        cancelled: b.cancelledAt !== null,
      });
      return {
        id: b.id,
        supplierName: b.supplier.name,
        supplierCategory: b.supplier.category,
        billNo: b.billNo,
        billDate: dayOf(b.billDate),
        dueDate: b.dueDate === null ? null : dayOf(b.dueDate),
        currency: b.currency,
        amountMinor: b.amountMinor,
        gstMinor: b.gstMinor,
        itcEligible: b.itcEligible,
        status: state.status,
        settledMinor: state.settledMinor,
        outstandingMinor: state.outstandingMinor,
        bookingNumber: b.booking?.number ?? null,
      };
    });
    const rows = entries.map(purchaseRow);
    return this.finish(p, meta, "purchase-register", q, rows);
  }

  /** Supplier payments by paid day, and their reversals (negative) by their recording day. */
  async supplierPaymentsRegister(
    p: Principal,
    q: FinanceExportQuery,
    meta: CrmMeta,
  ): Promise<FinanceExportResult> {
    assertSensitive(p, "supplier-payments-register");
    const billScope = {
      AND: [billScopeWhere(p, "finance.view"), billScopeWhere(p, "finance.export")],
    };
    const payments = await this.prisma.supplierPayment.findMany({
      where: {
        organizationId: p.organizationId,
        paidOn: dateRange(q),
        bill: { is: billScope },
      },
      select: PAYMENT_EXPORT_SELECT,
      orderBy: [{ paidOn: "asc" }, { id: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
    });
    const reversals = await this.prisma.supplierPaymentReversal.findMany({
      where: {
        organizationId: p.organizationId,
        reversedAt: istInstantRange(q),
        payment: { is: { bill: { is: billScope } } },
      },
      select: REVERSAL_EXPORT_SELECT,
      orderBy: [{ reversedAt: "asc" }, { id: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
    });
    const entries: SupplierPaymentEntry[] = [
      ...payments.map((x) => ({
        recordType: "PAYMENT" as const,
        id: x.id,
        date: dayOf(x.paidOn),
        supplierName: x.bill.supplier.name,
        billNo: x.bill.billNo,
        method: x.method,
        reference: x.reference,
        currency: x.bill.currency,
        amountMinor: x.amountMinor,
        tdsMinor: x.tdsMinor,
        inrPaise: x.inrPaise,
      })),
      ...reversals.map((r) => ({
        recordType: "REVERSAL" as const,
        id: r.id,
        date: istDateOf(r.reversedAt),
        supplierName: r.payment.bill.supplier.name,
        billNo: r.payment.bill.billNo,
        method: r.payment.method,
        reference: r.payment.reference,
        currency: r.payment.bill.currency,
        amountMinor: r.payment.amountMinor,
        tdsMinor: r.payment.tdsMinor,
        inrPaise: r.payment.inrPaise,
      })),
    ];
    const rows = withinExportLimit(entries).map(supplierPaymentRow);
    return this.finish(p, meta, "supplier-payments-register", q, rows);
  }

  /** Builds the CSV, then writes the audit row (register, range, count) in the same request. */
  private async finish(
    p: Principal,
    meta: CrmMeta,
    register: FinanceRegister,
    q: FinanceExportQuery,
    rows: readonly KeyedRow[],
  ): Promise<FinanceExportResult> {
    const csv = registerCsv(register, rows);
    await this.prisma.$transaction((tx) =>
      this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "FINANCE_EXPORTED",
        entityType: "Organization",
        entityId: p.organizationId,
        after: { register, from: q.from, to: q.to, rowCount: rows.length },
      }),
    );
    return { csv, rowCount: rows.length };
  }
}
