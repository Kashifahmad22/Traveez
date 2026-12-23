/**
 * FIN-004: draft invoices and credit notes (D-092). Orchestrator-owned.
 *
 *   GET   /invoices?bookingId&status&page        [finance.view]    → list (newest first)
 *   GET   /invoices/:id                          [finance.view]    → detail with its credit notes
 *   GET   /invoices/:id/pdf                      [finance.view]    → application/pdf
 *   POST  /bookings/:id/invoices                 [finance.create]  → detail (201; 200 on replay)
 *   POST  /invoices/:id/credit-notes             [finance.approve] → detail of the invoice (201; 200 on replay)
 *   GET   /credit-notes/:id/pdf                  [finance.view]    → application/pdf
 *   PUT   /gst-registrations/:id/address         [gst.edit]        → gstRegistrationSchema
 *
 * Production gate (FINANCIAL_AND_GST_RULES §8): while `productionInvoicingEnabled` is false (it is, and a
 * trigger keeps it so until the CA signs off) every invoice and credit note is a DRAFT: its own D-prefixed
 * number series (`DINV/2026-27/0001`, `DCN/2026-27/0001`), `draft: true`, the title "Draft invoice — not a
 * tax invoice" (credit notes: "Draft credit note — not a tax document") and a watermark with the same words
 * on every PDF page. `estimate` repeats the quotation's flag (rules not yet CA-approved).
 *
 * An invoice is issued by hand (finance) for a CONFIRMED, IN_PROGRESS or COMPLETED booking (else 422
 * `booking_not_confirmed`); one per booking until it is fully credited (else 422 `invoice_exists`). It copies
 * the accepted quotation version's stored customer pricing exactly: lines, tax lines, totals, supply model,
 * place of supply. Nothing is re-priced, so the invoice total equals the booking total; a version without
 * stored pricing → 422 `pricing_missing`. SAC per line comes from the tax rule snapshot (null if the rule has
 * none). Seller: the organisation's legal and trade name, plus the GST registration recorded in the
 * quotation's pricing snapshot, which must still be the default registration in force on the invoice date
 * (else 422 `registration_changed`; the tax split could differ), REGULAR (COMPOSITION/UNREGISTERED → 422
 * `registration_not_supported`: bill of supply is a CA question) and have a GSTIN and an address (else 422
 * `seller_details_incomplete`; the system never invents seller details). Buyer: the customer's name, type,
 * GSTIN and state at issue time, plus a billing address from the request, required when the customer has
 * a GSTIN (422 `billing_address_required`). Invoice date: today (Asia/Kolkata) by default, never later
 * (422 `date_in_future`). Number: gapless per organisation, document type, draft flag and financial year
 * (April–March of the document date), allocated under a row lock.
 *
 * A credit note reduces an invoice: FULL credits the remaining balance; PARTIAL credits `amountPaise`
 * (GST included), at most the balance (422 `exceeds_invoice_balance`; nothing left → 422
 * `invoice_fully_credited`). A partial amount is split over the invoice lines in proportion to their totals,
 * then within each line over its taxable value and tax components in proportion to their amounts, by the
 * largest-remainder method (`allocateAcross` in @ghar/money): exact to the paisa, provisional until the CA
 * answers §9 Q6 (tax on retained cancellation charges). FULL takes each line's remaining amounts. The note
 * date is today by default, not before the invoice date (422 `date_before_invoice`), not in the future.
 * Status: ISSUED → PARTIALLY_CREDITED → CREDITED.
 *
 * Invoices and credit notes are never edited or deleted (database triggers); a wrong invoice is fully
 * credited and issued again. Both PDFs render from the stored rows only.
 *
 * Access: every invoice route also needs `sensitive.customer_payments` (403 naming it). An invoice is
 * reached through its booking: the booking must be in the caller's scope for the route's finance key, as
 * for customer payments (D-079); else an identical 404. Idempotency by client key as for payments (same
 * body → 200 with the invoice; another body → 409 `IDEMPOTENCY_CONFLICT`). Audit in the same transaction:
 * INVOICE_ISSUED, CREDIT_NOTE_ISSUED (number, amounts), GST_REGISTRATION_ADDRESS_SET (the address is kept
 * as an append-only history; the latest one is used).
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
import { customerTypeSchema, employeeRefSchema } from "./customers.js";
import { minorUnitsSchema, nonNegativeMinorUnitsSchema } from "./money.js";
import { idempotencyKeySchema } from "./payments.js";
import {
  gstComponentSchema,
  gstinSchema,
  postalAddressSchema,
  pricingLineCategorySchema,
  stateCodeSchema,
  supplyModelSchema,
} from "./pricing.js";

// ---- Numbering (pure) ------------------------------------------------------------------------

/** Financial year (April–March) of a calendar date: "2026-04-01" → "2026-27". */
export function financialYearOf(date: string): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export const INVOICE_DOCUMENT_TYPES = ["INVOICE", "CREDIT_NOTE"] as const;
export type InvoiceDocumentType = (typeof INVOICE_DOCUMENT_TYPES)[number];

/** `DINV/2026-27/0001` (draft) or `INV/2026-27/0001`; credit notes `DCN/…`, `CN/…`. */
export function documentNumber(
  type: InvoiceDocumentType,
  draft: boolean,
  fy: string,
  seq: number,
): string {
  if (!Number.isInteger(seq) || seq < 1) throw new Error("Sequence starts at 1");
  const prefix = (draft ? "D" : "") + (type === "INVOICE" ? "INV" : "CN");
  return `${prefix}/${fy}/${String(seq).padStart(4, "0")}`;
}

export const invoiceDocumentNumberSchema = z
  .string()
  .regex(/^D?(INV|CN)\/[0-9]{4}-[0-9]{2}\/[0-9]{4,}$/, { error: "Not a document number" });

// ---- Requests --------------------------------------------------------------------------------

const reason = z.string().trim().min(5).max(500);
const positivePaise = nonNegativeMinorUnitsSchema.refine((v) => /^\d+$/.test(v) && BigInt(v) > 0n, {
  error: "Must be more than zero",
});

const billingAddressRequestSchema = z.strictObject({
  line1: z.string().trim().min(1).max(120),
  line2: z.string().trim().min(1).max(120).optional(),
  city: z.string().trim().min(1).max(60),
  stateCode: stateCodeSchema.optional(),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/, { error: "PIN code is 6 digits" }),
});

export const issueInvoiceRequestSchema = z.strictObject({
  idempotencyKey: idempotencyKeySchema,
  invoiceDate: calendarDateSchema.optional(),
  billingAddress: billingAddressRequestSchema.optional(),
});
export type IssueInvoiceRequest = z.infer<typeof issueInvoiceRequestSchema>;

export const issueCreditNoteRequestSchema = z
  .strictObject({
    idempotencyKey: idempotencyKeySchema,
    kind: z.enum(["FULL", "PARTIAL"]),
    /** GST included; PARTIAL only. */
    amountPaise: positivePaise.optional(),
    noteDate: calendarDateSchema.optional(),
    reason,
  })
  .superRefine((r, ctx) => {
    if (r.kind === "PARTIAL" && r.amountPaise === undefined)
      ctx.addIssue({
        code: "custom",
        path: ["amountPaise"],
        message: "Required for a partial note",
      });
    if (r.kind === "FULL" && r.amountPaise !== undefined)
      ctx.addIssue({
        code: "custom",
        path: ["amountPaise"],
        message: "A full note takes no amount",
      });
  });
export type IssueCreditNoteRequest = z.infer<typeof issueCreditNoteRequestSchema>;

export const setRegistrationAddressRequestSchema = z.strictObject({
  address: z.strictObject({
    line1: z.string().trim().min(1).max(120),
    line2: z.string().trim().min(1).max(120).optional(),
    city: z.string().trim().min(1).max(60),
    pincode: z.string().regex(/^[1-9][0-9]{5}$/, { error: "PIN code is 6 digits" }),
  }),
  reason,
});

export const INVOICE_STATUSES = ["ISSUED", "PARTIALLY_CREDITED", "CREDITED"] as const;
export const invoiceStatusSchema = z.enum(INVOICE_STATUSES);

export const invoiceListQuerySchema = pageQuerySchema.extend({
  bookingId: idSchema.optional(),
  status: invoiceStatusSchema.optional(),
});

// ---- Views -----------------------------------------------------------------------------------

export const invoiceLineSchema = z.strictObject({
  lineNo: z.number().int().min(1),
  category: pricingLineCategorySchema,
  description: z.string(),
  sac: z.string().nullable(),
  quantity: z.number().int(),
  taxablePaise: minorUnitsSchema,
  tax: z.array(
    z.strictObject({
      component: gstComponentSchema,
      rateBps: z.number().int().min(0).max(10_000),
      amountPaise: minorUnitsSchema,
    }),
  ),
  taxPaise: minorUnitsSchema,
  totalPaise: minorUnitsSchema,
});

const taxSummarySchema = z.array(
  z.strictObject({
    component: gstComponentSchema,
    rateBps: z.number().int().min(0).max(10_000),
    taxablePaise: minorUnitsSchema,
    amountPaise: minorUnitsSchema,
  }),
);
const totalsSchema = z.strictObject({
  taxablePaise: minorUnitsSchema,
  taxPaise: minorUnitsSchema,
  totalPaise: minorUnitsSchema,
});

export const creditNoteSchema = z.strictObject({
  id: idSchema,
  number: invoiceDocumentNumberSchema,
  noteDate: calendarDateSchema,
  kind: z.enum(["FULL", "PARTIAL"]),
  reason: z.string(),
  lines: z.array(invoiceLineSchema),
  taxSummary: taxSummarySchema,
  totals: totalsSchema,
  issuedBy: employeeRefSchema,
  issuedAt: instantSchema,
});
export type CreditNote = z.infer<typeof creditNoteSchema>;

export const invoiceSummarySchema = z.strictObject({
  id: idSchema,
  number: invoiceDocumentNumberSchema,
  invoiceDate: calendarDateSchema,
  draft: z.boolean(),
  booking: z.strictObject({ bookingId: idSchema, number: z.string() }),
  buyer: z.strictObject({
    name: z.string(),
    customerType: customerTypeSchema,
    gstin: gstinSchema.nullable(),
    stateCode: stateCodeSchema.nullable(),
    billingAddress: postalAddressSchema
      .extend({ stateCode: stateCodeSchema.nullable() })
      .nullable(),
  }),
  totals: totalsSchema,
  status: invoiceStatusSchema,
  creditedPaise: minorUnitsSchema,
  balancePaise: minorUnitsSchema,
  issuedAt: instantSchema,
});
export type InvoiceSummary = z.infer<typeof invoiceSummarySchema>;

export const invoiceDetailSchema = invoiceSummarySchema.extend({
  documentTitle: z.string(),
  supplyModel: supplyModelSchema,
  placeOfSupplyStateCode: stateCodeSchema,
  estimate: z.boolean(),
  seller: z.strictObject({
    legalName: z.string(),
    tradeName: z.string(),
    gstin: gstinSchema,
    stateCode: stateCodeSchema,
    address: postalAddressSchema,
  }),
  lines: z.array(invoiceLineSchema),
  taxSummary: taxSummarySchema,
  issuedBy: employeeRefSchema,
  allowedActions: z.array(z.enum(["credit_note"])),
  /** Oldest first. */
  creditNotes: z.array(creditNoteSchema),
});
export type InvoiceDetail = z.infer<typeof invoiceDetailSchema>;

export const invoiceListResultSchema = pageResultSchema(invoiceSummarySchema);

export const INVOICE_BUSINESS_RULE_CODES = [
  "booking_not_confirmed",
  "invoice_exists",
  "pricing_missing",
  "seller_details_incomplete",
  "registration_not_supported",
  "registration_changed",
  "billing_address_required",
  "date_in_future",
  "date_before_invoice",
  "exceeds_invoice_balance",
  "invoice_fully_credited",
] as const;

export const INVOICE_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/invoices", permission: "finance.view" },
  { method: "GET", path: "/invoices/:id", permission: "finance.view" },
  { method: "GET", path: "/invoices/:id/pdf", permission: "finance.view" },
  { method: "POST", path: "/bookings/:id/invoices", permission: "finance.create" },
  { method: "POST", path: "/invoices/:id/credit-notes", permission: "finance.approve" },
  { method: "GET", path: "/credit-notes/:id/pdf", permission: "finance.view" },
  { method: "PUT", path: "/gst-registrations/:id/address", permission: "gst.edit" },
]);
