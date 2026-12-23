/**
 * Pure rules of draft invoices and credit notes (FIN-004-BE, D-092): request hashes for idempotent replays,
 * the balance and remaining amounts of an invoice, the split of a credit note over the invoice lines, the tax
 * summary and the status. No I/O; unit-tested (test/invoice-rules.spec.ts).
 *
 * Amounts are bigint paise throughout. A line's "parts" are [taxable, tax component 1, tax component 2, ...] in
 * the order the quotation line stored its tax lines; a partial credit note is split over the remaining parts of
 * each line by `allocateAcross` (largest remainder, exact to the paisa), a full note takes the remaining parts.
 */
import { createHash } from "node:crypto";
import type { IssueCreditNoteRequest, IssueInvoiceRequest } from "@ghar/contracts";
import { allocateAcross } from "@ghar/money";

/** FULL credits the remaining balance; PARTIAL credits a given amount (GST included). */
export type CreditNoteKindValue = "FULL" | "PARTIAL";

export type InvoiceStatusValue = "ISSUED" | "PARTIALLY_CREDITED" | "CREDITED";

/** One tax line of an invoice or credit line, as stored (amounts in paise). */
export interface TaxPart {
  component: string;
  rateBps: number;
  amountPaise: bigint;
}

/** One invoice line: its taxable value and tax lines. */
export interface InvoiceLineAmounts {
  id: string;
  taxablePaise: bigint;
  tax: readonly TaxPart[];
}

/** One credit line of a note (linked to the invoice line it credits). */
export interface CreditLineAmounts {
  invoiceLineId: string;
  taxablePaise: bigint;
  tax: readonly TaxPart[];
}

/** One credit line to store: the share of an invoice line credited by a note. */
export interface CreditLineShare {
  invoiceLineId: string;
  taxablePaise: bigint;
  tax: TaxPart[];
  taxPaise: bigint;
  totalPaise: bigint;
}

/** The request hash of an invoice issue: the booking and the body, never the idempotency key. */
export function invoiceRequestHash(bookingId: string, b: IssueInvoiceRequest): string {
  const canonical = JSON.stringify([
    bookingId,
    b.invoiceDate ?? null,
    b.billingAddress === undefined
      ? null
      : [
          b.billingAddress.line1,
          b.billingAddress.line2 ?? null,
          b.billingAddress.city,
          b.billingAddress.stateCode ?? null,
          b.billingAddress.pincode,
        ],
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

/** The request hash of a credit note: the invoice and the body, never the idempotency key. */
export function creditNoteRequestHash(invoiceId: string, b: IssueCreditNoteRequest): string {
  const canonical = JSON.stringify([
    invoiceId,
    b.kind,
    b.amountPaise === undefined ? null : BigInt(b.amountPaise).toString(),
    b.noteDate ?? null,
    b.reason,
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

/** The parts of one line: taxable first, then each tax line in order. */
export function partsOf(line: { taxablePaise: bigint; tax: readonly TaxPart[] }): bigint[] {
  return [line.taxablePaise, ...line.tax.map((t) => t.amountPaise)];
}

/** Sum of a list of paise. */
export function sumOf(values: readonly bigint[]): bigint {
  return values.reduce((a, b) => a + b, 0n);
}

/**
 * What the notes already credited, per invoice line, as parts (taxable, then each tax line by position). Tax
 * lines are matched by position: a note keeps every tax line of its invoice line, zero or not.
 */
export function creditedPartsByLine(
  lines: readonly InvoiceLineAmounts[],
  notes: readonly (readonly CreditLineAmounts[])[],
): Map<string, bigint[]> {
  const out = new Map<string, bigint[]>();
  for (const l of lines)
    out.set(
      l.id,
      partsOf({ taxablePaise: 0n, tax: l.tax.map((t) => ({ ...t, amountPaise: 0n })) }),
    );
  for (const note of notes) {
    for (const c of note) {
      const acc = out.get(c.invoiceLineId);
      if (!acc) throw new Error(`credit line refers to an unknown invoice line ${c.invoiceLineId}`);
      const parts = partsOf(c);
      if (parts.length !== acc.length)
        throw new Error("credit line tax lines differ from the invoice line");
      parts.forEach((v, i) => {
        acc[i] = (acc[i] ?? 0n) + v;
      });
    }
  }
  return out;
}

/** Remaining parts of each invoice line: the line's parts minus what is already credited (never negative). */
export function remainingPartsOf(
  lines: readonly InvoiceLineAmounts[],
  credited: ReadonlyMap<string, bigint[]>,
): bigint[][] {
  return lines.map((l) => {
    const full = partsOf(l);
    const done = credited.get(l.id) ?? full.map(() => 0n);
    return full.map((v, i) => {
      const left = v - (done[i] ?? 0n);
      if (left < 0n) throw new Error("credited more than the invoice line holds");
      return left;
    });
  });
}

/**
 * The shares of a note over the lines' remaining parts. FULL takes everything remaining; PARTIAL splits `amount`
 * by `allocateAcross` (over the lines in proportion to their remaining totals, then within a line over its
 * parts). The caller guarantees 0 < amount ≤ Σ remaining.
 */
export function shareParts(
  kind: CreditNoteKindValue,
  amount: bigint,
  remaining: readonly (readonly bigint[])[],
): bigint[][] {
  if (kind === "FULL") return remaining.map((r) => [...r]);
  return allocateAcross(amount, remaining);
}

/**
 * The credit lines of a note from the shares. A line with nothing credited is left out. `tax` keeps every tax
 * line of the invoice line, in order, so `creditedPartsByLine` can match them by position.
 */
export function creditLinesOf(
  lines: readonly InvoiceLineAmounts[],
  shares: readonly (readonly bigint[])[],
): CreditLineShare[] {
  const out: CreditLineShare[] = [];
  lines.forEach((l, i) => {
    const s = shares[i] ?? [];
    const total = sumOf(s);
    if (total === 0n) return;
    const tax = l.tax.map((t, j) => ({
      component: t.component,
      rateBps: t.rateBps,
      amountPaise: s[j + 1] ?? 0n,
    }));
    out.push({
      invoiceLineId: l.id,
      taxablePaise: s[0] ?? 0n,
      tax,
      taxPaise: sumOf(tax.map((t) => t.amountPaise)),
      totalPaise: total,
    });
  });
  return out;
}

const COMPONENT_ORDER = ["CGST", "SGST", "IGST"] as const;

/** Tax summary grouped by component and rate; the taxable value is the line value of each line that carries it. */
export function taxSummaryOf(
  lines: readonly { taxablePaise: bigint; tax: readonly TaxPart[] }[],
): { component: string; rateBps: number; taxablePaise: bigint; amountPaise: bigint }[] {
  const groups = new Map<
    string,
    { component: string; rateBps: number; taxablePaise: bigint; amountPaise: bigint }
  >();
  for (const l of lines) {
    const seen = new Set<string>();
    for (const t of l.tax) {
      const key = `${t.component}|${t.rateBps}`;
      const g = groups.get(key) ?? {
        component: t.component,
        rateBps: t.rateBps,
        taxablePaise: 0n,
        amountPaise: 0n,
      };
      if (!seen.has(key)) {
        seen.add(key);
        g.taxablePaise += l.taxablePaise;
      }
      g.amountPaise += t.amountPaise;
      groups.set(key, g);
    }
  }
  const rank = (c: string) => {
    const i = (COMPONENT_ORDER as readonly string[]).indexOf(c);
    return i === -1 ? COMPONENT_ORDER.length : i;
  };
  return [...groups.values()].sort(
    (a, b) => rank(a.component) - rank(b.component) || a.rateBps - b.rateBps,
  );
}

/** ISSUED with nothing credited, PARTIALLY_CREDITED while a balance is left, CREDITED at zero. */
export function statusOf(totalPaise: bigint, creditedPaise: bigint): InvoiceStatusValue {
  if (creditedPaise <= 0n) return "ISSUED";
  return creditedPaise >= totalPaise ? "CREDITED" : "PARTIALLY_CREDITED";
}

export const DRAFT_INVOICE_TITLE = "Draft invoice — not a tax invoice";
export const DRAFT_CREDIT_NOTE_TITLE = "Draft credit note — not a tax document";
export const INVOICE_TITLE = "Tax invoice";
export const CREDIT_NOTE_TITLE = "Credit note";

/** The title of an invoice document (draft or not). */
export function invoiceTitleOf(draft: boolean): string {
  return draft ? DRAFT_INVOICE_TITLE : INVOICE_TITLE;
}

/** A credit note is a draft when its number carries the D prefix (`DCN/…`). */
export function creditNoteIsDraft(number: string): boolean {
  return number.startsWith("D");
}

export function creditNoteTitleOf(number: string): string {
  return creditNoteIsDraft(number) ? DRAFT_CREDIT_NOTE_TITLE : CREDIT_NOTE_TITLE;
}
