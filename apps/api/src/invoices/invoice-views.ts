/**
 * Views of invoices and credit notes (FIN-004-BE, D-092): stored rows to the contract shapes. Every view is built
 * from the stored rows only (the frozen seller and buyer snapshots, the lines, the notes); nothing is re-priced.
 * Strict contract parse on the way out.
 */
import {
  type CreditNote,
  type InvoiceDetail,
  type InvoiceSummary,
  creditNoteSchema,
  invoiceDetailSchema,
  invoiceSummarySchema,
} from "@ghar/contracts";
import { type CreditLineShare, invoiceTitleOf, statusOf, taxSummaryOf } from "./invoice-rules";

/** The stored tax line (amounts as decimal strings). */
export interface StoredTaxLine {
  component: string;
  rateBps: number;
  amountPaise: string;
}

/** The frozen seller block (written at issue). */
export interface SellerSnapshot {
  legalName: string;
  tradeName: string;
  gstin: string;
  stateCode: string;
  address: { line1: string; line2: string | null; city: string; pincode: string };
}

/** The frozen buyer block (written at issue). */
export interface BuyerSnapshot {
  name: string;
  customerType: InvoiceSummary["buyer"]["customerType"];
  gstin: string | null;
  stateCode: string | null;
  billingAddress: {
    line1: string;
    line2: string | null;
    city: string;
    pincode: string;
    stateCode: string | null;
  } | null;
}

export interface StoredLine {
  lineNo: number;
  category: string;
  description: string;
  sac: string | null;
  quantity: number;
  taxablePaise: bigint;
  tax: unknown;
  taxPaise: bigint;
  totalPaise: bigint;
}

export interface StoredCreditNote {
  id: string;
  number: string;
  noteDate: Date;
  kind: "FULL" | "PARTIAL";
  reason: string;
  taxablePaise: bigint;
  taxPaise: bigint;
  totalPaise: bigint;
  issuedAt: Date;
  issuedBy: { id: string; name: string };
  lines: StoredLine[];
}

export interface StoredInvoice {
  id: string;
  number: string;
  invoiceDate: Date;
  draft: boolean;
  estimate: boolean;
  supplyModel: InvoiceDetail["supplyModel"];
  placeOfSupplyStateCode: string;
  sellerSnapshot: unknown;
  buyerSnapshot: unknown;
  taxablePaise: bigint;
  taxPaise: bigint;
  totalPaise: bigint;
  issuedAt: Date;
  issuedBy: { id: string; name: string };
  booking: { id: string; number: string };
  lines: StoredLine[];
  creditNotes: StoredCreditNote[];
}

/** YYYY-MM-DD of a DATE column (stored at UTC midnight). */
export const dayOf = (d: Date): string => d.toISOString().slice(0, 10);

const taxOf = (json: unknown): StoredTaxLine[] => json as StoredTaxLine[];

/** A stored line as the contract shows it (the tax lines keep their component, rate and amount). */
export function lineView(l: StoredLine) {
  return {
    lineNo: l.lineNo,
    category: l.category as never,
    description: l.description,
    sac: l.sac,
    quantity: l.quantity,
    taxablePaise: l.taxablePaise.toString(),
    tax: taxOf(l.tax).map((t) => ({
      component: t.component as never,
      rateBps: t.rateBps,
      amountPaise: t.amountPaise,
    })),
    taxPaise: l.taxPaise.toString(),
    totalPaise: l.totalPaise.toString(),
  };
}

const partsOfStored = (lines: StoredLine[]) =>
  lines.map((l) => ({
    taxablePaise: l.taxablePaise,
    tax: taxOf(l.tax).map((t) => ({
      component: t.component,
      rateBps: t.rateBps,
      amountPaise: BigInt(t.amountPaise),
    })),
  }));

/** Taxes of the lines grouped by component and rate, in the contract shape. */
export function taxSummaryView(lines: StoredLine[]) {
  return taxSummaryOf(partsOfStored(lines)).map((g) => ({
    component: g.component as never,
    rateBps: g.rateBps,
    taxablePaise: g.taxablePaise.toString(),
    amountPaise: g.amountPaise.toString(),
  }));
}

/** Credited amount of an invoice: the sum of its notes' totals. */
export function creditedOf(notes: readonly { totalPaise: bigint }[]): bigint {
  return notes.reduce((a, n) => a + n.totalPaise, 0n);
}

/** The credit note view. */
export function creditNoteView(n: StoredCreditNote): CreditNote {
  return creditNoteSchema.parse({
    id: n.id,
    number: n.number,
    noteDate: dayOf(n.noteDate),
    kind: n.kind,
    reason: n.reason,
    lines: n.lines.map(lineView),
    taxSummary: taxSummaryView(n.lines),
    totals: {
      taxablePaise: n.taxablePaise.toString(),
      taxPaise: n.taxPaise.toString(),
      totalPaise: n.totalPaise.toString(),
    },
    issuedBy: { employeeId: n.issuedBy.id, name: n.issuedBy.name },
    issuedAt: n.issuedAt.toISOString(),
  });
}

/** The invoice summary (list row and head of the detail). */
export function invoiceSummaryView(
  i: Pick<
    StoredInvoice,
    | "id"
    | "number"
    | "invoiceDate"
    | "draft"
    | "buyerSnapshot"
    | "taxablePaise"
    | "taxPaise"
    | "totalPaise"
    | "issuedAt"
    | "booking"
  >,
  credited: bigint,
): InvoiceSummary {
  const buyer = i.buyerSnapshot as BuyerSnapshot;
  const balance = i.totalPaise - credited;
  return invoiceSummarySchema.parse({
    id: i.id,
    number: i.number,
    invoiceDate: dayOf(i.invoiceDate),
    draft: i.draft,
    booking: { bookingId: i.booking.id, number: i.booking.number },
    buyer: {
      name: buyer.name,
      customerType: buyer.customerType,
      gstin: buyer.gstin,
      stateCode: buyer.stateCode,
      billingAddress: buyer.billingAddress,
    },
    totals: {
      taxablePaise: i.taxablePaise.toString(),
      taxPaise: i.taxPaise.toString(),
      totalPaise: i.totalPaise.toString(),
    },
    status: statusOf(i.totalPaise, credited),
    creditedPaise: credited.toString(),
    balancePaise: balance.toString(),
    issuedAt: i.issuedAt.toISOString(),
  });
}

/** The invoice detail. `canCredit`: the caller holds finance.approve on the booking (and the sensitive key). */
export function invoiceDetailView(i: StoredInvoice, canCredit: boolean): InvoiceDetail {
  const credited = creditedOf(i.creditNotes);
  const seller = i.sellerSnapshot as SellerSnapshot;
  const summary = invoiceSummaryView(i, credited);
  const balance = i.totalPaise - credited;
  return invoiceDetailSchema.parse({
    ...summary,
    documentTitle: invoiceTitleOf(i.draft),
    supplyModel: i.supplyModel,
    placeOfSupplyStateCode: i.placeOfSupplyStateCode,
    estimate: i.estimate,
    seller: {
      legalName: seller.legalName,
      tradeName: seller.tradeName,
      gstin: seller.gstin,
      stateCode: seller.stateCode,
      address: seller.address,
    },
    lines: i.lines.map(lineView),
    taxSummary: taxSummaryView(i.lines),
    issuedBy: { employeeId: i.issuedBy.id, name: i.issuedBy.name },
    allowedActions: canCredit && balance > 0n ? ["credit_note"] : [],
    creditNotes: i.creditNotes.map(creditNoteView),
  });
}

/** The stored form of a credit line (the shape `creditLinesOf` produces) for the insert. */
export function creditLineRow(s: CreditLineShare, lineNo: number, src: StoredLine) {
  return {
    lineNo,
    category: src.category,
    description: src.description,
    sac: src.sac,
    quantity: src.quantity,
    taxablePaise: s.taxablePaise,
    tax: s.tax.map((t) => ({
      component: t.component,
      rateBps: t.rateBps,
      amountPaise: t.amountPaise.toString(),
    })),
    taxPaise: s.taxPaise,
    totalPaise: s.totalPaise,
  };
}
