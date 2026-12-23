/**
 * FIN-008: supplier bills and payments (payables, D-091). Orchestrator-owned.
 *
 *   GET   /supplier-bills?supplierId&bookingId&status&overdue&page  [finance.view]    → list (newest bill date first)
 *   POST  /supplier-bills                                        [finance.create]  → detail (201)
 *   GET   /supplier-bills/:id                                    [finance.view]    → detail
 *   POST  /supplier-bills/:id/cancel                             [finance.edit]    → detail
 *   POST  /supplier-bills/:id/payments                           [finance.create]  → detail (201; 200 on replay)
 *   POST  /supplier-payments/:id/reverse                         [finance.approve] → detail of its bill
 *
 * A bill is what a supplier charges the agency: supplier, the supplier's bill number and date, an optional
 * due date, currency and total in that currency's minor units; for an INR bill also the GST included and
 * whether input tax credit is claimable (`itcEligible`; the CA decides how it is used later). It may point
 * at a booking and one of its services (BOOK-002). Bills are never edited: a wrong bill is cancelled (with
 * a reason, only while nothing is settled) and entered again.
 *
 * Payments are append-only. Each records the amount paid in the bill's currency, the date, method and
 * reference, an optional TDS amount deducted (INR bills only; recorded as given, never calculated), and for
 * a foreign-currency bill the INR actually paid (`inrPaise`, required; kept for the Phase 6 FX gain/loss
 * report). A wrong payment is reversed once, with a reason; the reversal row is append-only too.
 * Settlement (`billSettlement`): settled = Σ (amount + TDS) of payments not reversed; outstanding =
 * total − settled; UNPAID / PARTIALLY_PAID / PAID, or CANCELLED. A payment never exceeds the outstanding
 * amount (422 `exceeds_outstanding`, checked under a row lock). `overdue`: due date before today
 * (Asia/Kolkata) and not PAID or CANCELLED.
 *
 * Rules: supplier missing or of another organisation → 422 `supplier_not_found` (archived suppliers are
 * allowed: bills arrive late); same supplier and bill number among non-cancelled bills (case and spaces
 * ignored) → 422 `duplicate_bill`; a booking service whose supplier is set and differs → 422
 * `supplier_mismatch`; the service must belong to the booking (else 404 like a missing booking). Paying or
 * cancelling a cancelled bill → 422 `bill_cancelled`; cancelling with anything settled → 422
 * `bill_has_payments`; a payment dated after today → 422 `payment_in_future`; reversing twice → 422
 * `already_reversed`; `inrPaise` missing on a foreign bill → 422 `inr_amount_required`, given on an INR
 * bill → 422 `inr_amount_not_allowed`; TDS above zero on a foreign bill → 422 `tds_not_allowed`.
 * Duplicates: every payment carries a client `idempotencyKey` (unique per organisation); a replay with the
 * same body answers 200 with the bill, a different body with the same key → 409.
 *
 * Access: every route also needs `sensitive.supplier_payments` (403 naming it). A bill is a scoped record
 * for the route's finance key (owner = creator, department = creator's primary department; no assignees);
 * missing, foreign and out-of-scope bills or payments → identical 404. Linking a booking needs that booking
 * in the caller's scope for the route's finance key, as for customer payments (D-079); else 404.
 * `allowedActions` (pay, cancel) and each payment's `canReverse` reflect the caller's keys and the state.
 * The supplier appears only as id, name and category. Writes are audited in the same transaction
 * (SUPPLIER_BILL_*, SUPPLIER_PAYMENT_*; amounts are kept in the audit row, never bank details).
 */
import { z } from "zod";
import {
  calendarDateSchema,
  idSchema,
  instantSchema,
  pageQuerySchema,
  pageResultSchema,
} from "./common.js";
import type { CrmRoute } from "./crm.js";
import { employeeRefSchema } from "./customers.js";
import { currencyCodeSchema, minorUnitsSchema, nonNegativeMinorUnitsSchema } from "./money.js";
import { idempotencyKeySchema, paymentMethodSchema } from "./payments.js";
import { supplierCategorySchema } from "./suppliers.js";

export const SUPPLIER_BILL_STATUSES = ["UNPAID", "PARTIALLY_PAID", "PAID", "CANCELLED"] as const;
export const supplierBillStatusSchema = z.enum(SUPPLIER_BILL_STATUSES);
export type SupplierBillStatus = z.infer<typeof supplierBillStatusSchema>;

export const SUPPLIER_BILL_ALLOWED_ACTIONS = ["pay", "cancel"] as const;

export const SUPPLIER_BILL_BUSINESS_RULE_CODES = [
  "supplier_not_found",
  "duplicate_bill",
  "supplier_mismatch",
  "bill_cancelled",
  "bill_has_payments",
  "exceeds_outstanding",
  "payment_in_future",
  "already_reversed",
  "inr_amount_required",
  "inr_amount_not_allowed",
  "tds_not_allowed",
] as const;

/** Settlement of one bill from its payments (integer minor units of the bill's currency). */
export function billSettlement(input: {
  amountMinor: bigint;
  payments: readonly { amountMinor: bigint; tdsMinor: bigint; reversed: boolean }[];
  cancelled: boolean;
}): { settledMinor: bigint; outstandingMinor: bigint; status: SupplierBillStatus } {
  if (input.cancelled) return { settledMinor: 0n, outstandingMinor: 0n, status: "CANCELLED" };
  let settled = 0n;
  for (const p of input.payments) if (!p.reversed) settled += p.amountMinor + p.tdsMinor;
  const outstanding = input.amountMinor - settled;
  const status: SupplierBillStatus =
    settled === 0n ? "UNPAID" : outstanding > 0n ? "PARTIALLY_PAID" : "PAID";
  return { settledMinor: settled, outstandingMinor: outstanding, status };
}

/** BigInt of an integer string, or null (refinements still run after a failed format check). */
function toBig(v: string | undefined): bigint | null {
  return v !== undefined && /^-?\d+$/.test(v) ? BigInt(v) : null;
}

const positiveMinor = nonNegativeMinorUnitsSchema.refine((v) => (toBig(v) ?? 0n) > 0n, {
  error: "Must be more than zero",
});
const text = (max: number) => z.string().trim().min(1).max(max);
const reason = z.string().trim().min(5).max(500);

// ---- Requests --------------------------------------------------------------------------------

export const createSupplierBillRequestSchema = z
  .strictObject({
    supplierId: idSchema,
    billNo: text(60),
    billDate: calendarDateSchema,
    dueDate: calendarDateSchema.optional(),
    currency: currencyCodeSchema,
    /** Bill total in the currency's minor units, GST included. */
    amountMinor: positiveMinor,
    /** GST included in the total (INR bills only; required for them, "0" when none). */
    gstMinor: nonNegativeMinorUnitsSchema.optional(),
    itcEligible: z.boolean().default(false),
    bookingId: idSchema.optional(),
    bookingServiceId: idSchema.optional(),
    notes: text(2000).optional(),
  })
  .superRefine((b, ctx) => {
    if (b.dueDate && b.dueDate < b.billDate)
      ctx.addIssue({ code: "custom", path: ["dueDate"], message: "Before the bill date" });
    if (b.currency === "INR") {
      if (b.gstMinor === undefined)
        ctx.addIssue({ code: "custom", path: ["gstMinor"], message: "Required for an INR bill" });
      else {
        const gst = toBig(b.gstMinor);
        const total = toBig(b.amountMinor);
        if (gst !== null && total !== null && gst > total)
          ctx.addIssue({ code: "custom", path: ["gstMinor"], message: "More than the bill total" });
      }
    } else {
      if (b.gstMinor !== undefined)
        ctx.addIssue({ code: "custom", path: ["gstMinor"], message: "Only for INR bills" });
      if (b.itcEligible)
        ctx.addIssue({ code: "custom", path: ["itcEligible"], message: "Only for INR bills" });
    }
    if (b.bookingServiceId && !b.bookingId)
      ctx.addIssue({ code: "custom", path: ["bookingId"], message: "Required with a service" });
  });
export type CreateSupplierBillRequest = z.infer<typeof createSupplierBillRequestSchema>;

export const cancelSupplierBillRequestSchema = z.strictObject({ reason });

export const recordSupplierPaymentRequestSchema = z.strictObject({
  idempotencyKey: idempotencyKeySchema,
  /** Paid in the bill's currency (minor units). */
  amountMinor: positiveMinor,
  /** TDS deducted and kept by the agency (INR bills only), counted towards settling the bill. */
  tdsMinor: nonNegativeMinorUnitsSchema.default("0"),
  /** INR actually paid, for a foreign-currency bill (required there, refused for INR bills). */
  inrPaise: positiveMinor.optional(),
  paidOn: calendarDateSchema,
  method: paymentMethodSchema,
  reference: text(100),
  notes: text(1000).optional(),
});
export type RecordSupplierPaymentRequest = z.infer<typeof recordSupplierPaymentRequestSchema>;

export const reverseSupplierPaymentRequestSchema = z.strictObject({ reason });

export const supplierBillListQuerySchema = pageQuerySchema.extend({
  supplierId: idSchema.optional(),
  bookingId: idSchema.optional(),
  status: supplierBillStatusSchema.optional(),
  overdue: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
});

// ---- Responses -------------------------------------------------------------------------------

const supplierRefSchema = z.strictObject({
  supplierId: idSchema,
  name: z.string(),
  category: supplierCategorySchema,
});

export const supplierPaymentSchema = z.strictObject({
  id: idSchema,
  amountMinor: minorUnitsSchema,
  tdsMinor: minorUnitsSchema,
  inrPaise: minorUnitsSchema.nullable(),
  paidOn: calendarDateSchema,
  method: paymentMethodSchema,
  reference: z.string(),
  notes: z.string().nullable(),
  recordedBy: employeeRefSchema,
  recordedAt: instantSchema,
  reversal: z
    .strictObject({ reason: z.string(), reversedBy: employeeRefSchema, reversedAt: instantSchema })
    .nullable(),
  /** The caller may reverse it now (finance.approve in scope, not yet reversed). */
  canReverse: z.boolean(),
});
export type SupplierPayment = z.infer<typeof supplierPaymentSchema>;

export const supplierBillSummarySchema = z.strictObject({
  id: idSchema,
  supplier: supplierRefSchema,
  billNo: z.string(),
  billDate: calendarDateSchema,
  dueDate: calendarDateSchema.nullable(),
  currency: currencyCodeSchema,
  amountMinor: minorUnitsSchema,
  gstMinor: minorUnitsSchema.nullable(),
  itcEligible: z.boolean(),
  booking: z.strictObject({ bookingId: idSchema, number: z.string() }).nullable(),
  status: supplierBillStatusSchema,
  settledMinor: minorUnitsSchema,
  outstandingMinor: minorUnitsSchema,
  overdue: z.boolean(),
  createdAt: instantSchema,
});
export type SupplierBillSummary = z.infer<typeof supplierBillSummarySchema>;

export const supplierBillDetailSchema = supplierBillSummarySchema.extend({
  bookingService: z
    .strictObject({ serviceId: idSchema, lineNo: z.number().int().min(1), description: z.string() })
    .nullable(),
  notes: z.string().nullable(),
  cancellationReason: z.string().nullable(),
  createdBy: employeeRefSchema,
  allowedActions: z.array(z.enum(SUPPLIER_BILL_ALLOWED_ACTIONS)),
  /** Oldest first. */
  payments: z.array(supplierPaymentSchema),
});
export type SupplierBillDetail = z.infer<typeof supplierBillDetailSchema>;

export const supplierBillListResultSchema = pageResultSchema(supplierBillSummarySchema);

// ---- Routes ----------------------------------------------------------------------------------

export const SUPPLIER_BILL_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/supplier-bills", permission: "finance.view" },
  { method: "POST", path: "/supplier-bills", permission: "finance.create" },
  { method: "GET", path: "/supplier-bills/:id", permission: "finance.view" },
  { method: "POST", path: "/supplier-bills/:id/cancel", permission: "finance.edit" },
  { method: "POST", path: "/supplier-bills/:id/payments", permission: "finance.create" },
  { method: "POST", path: "/supplier-payments/:id/reverse", permission: "finance.approve" },
]);
