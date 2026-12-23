/**
 * HTML of invoices and credit notes (FIN-004-BE, D-092). A pure function of the stored view (the frozen seller and
 * buyer snapshots, the lines and the notes): the PDF never reads the live booking, customer or organisation.
 * While a document is a draft its title says so, and a diagonal watermark "DRAFT – NOT A TAX INVOICE" is fixed to
 * the page, so Chromium repeats it on every printed page (FINANCIAL_AND_GST_RULES §8). Every value passes through
 * the quotation template's escape.
 */
import type { CreditNote, InvoiceDetail } from "@ghar/contracts";
import { escapeHtml } from "../quotations/quotation-pdf-template";
import { formatBps, formatIsoDate, formatPaise } from "../quotations/quotation-pdf-format";
import { creditNoteIsDraft } from "./invoice-rules";

export const DRAFT_WATERMARK = "DRAFT – NOT A TAX INVOICE";

const t = (value: string | number | null | undefined): string =>
  value === null || value === undefined ? "" : escapeHtml(String(value));

const STYLE = `
@page { size: A4; }
body { font-family: Helvetica, Arial, sans-serif; color: #1f2933; font-size: 11px; line-height: 1.4; margin: 0; }
h1 { font-size: 18px; margin: 12px 0 4px; letter-spacing: 0.4px; }
header.brand { border-bottom: 2px solid #1f4e79; padding-bottom: 6px; }
.trade { font-size: 16px; font-weight: bold; color: #1f4e79; }
.legal { font-size: 9px; color: #52606d; }
.notice { margin: 10px 0; padding: 6px 8px; border: 1px solid #c9d1db; background: #f5f7fa; }
table { border-collapse: collapse; width: 100%; }
table.grid th, table.grid td { border-bottom: 1px solid #d9dee5; padding: 4px 6px; text-align: left; vertical-align: top; }
table.grid th { background: #f0f3f7; font-weight: bold; }
td.num, th.num { text-align: right; white-space: nowrap; }
.parties td { width: 50%; vertical-align: top; padding-right: 10px; }
.label { color: #52606d; font-size: 9px; text-transform: uppercase; }
.total td { font-weight: bold; }
.watermark { position: fixed; top: 38%; left: -5%; width: 110%; text-align: center; font-size: 44px; font-weight: bold;
  color: rgba(180, 30, 30, 0.14); transform: rotate(-32deg); letter-spacing: 2px; pointer-events: none; }
`;

function addressLines(a: {
  line1: string;
  line2?: string | null;
  city: string;
  pincode: string;
}): string {
  return [a.line1, a.line2 ?? "", `${a.city} ${a.pincode}`]
    .filter((x) => x.trim() !== "")
    .map(t)
    .join("<br>");
}

function watermark(draft: boolean): string {
  return draft ? `<div class="watermark">${t(DRAFT_WATERMARK)}</div>` : "";
}

function taxText(tax: { component: string; rateBps: number; amountPaise: string }[]): string {
  return tax
    .map((x) => `${t(x.component)} ${formatBps(x.rateBps)} ${formatPaise(x.amountPaise)}`)
    .join("<br>");
}

function linesTable(lines: InvoiceDetail["lines"]): string {
  const rows = lines
    .map(
      (l) => `<tr>
<td>${l.lineNo}</td>
<td>${t(l.description)}</td>
<td>${t(l.sac ?? "")}</td>
<td class="num">${l.quantity}</td>
<td class="num">${formatPaise(l.taxablePaise)}</td>
<td>${taxText(l.tax)}</td>
<td class="num">${formatPaise(l.totalPaise)}</td>
</tr>`,
    )
    .join("\n");
  return `<table class="grid"><thead><tr>
<th>#</th><th>Description</th><th>SAC</th><th class="num">Qty</th><th class="num">Taxable (INR)</th><th>Tax</th><th class="num">Total (INR)</th>
</tr></thead><tbody>${rows}</tbody></table>`;
}

function taxSummaryTable(summary: InvoiceDetail["taxSummary"]): string {
  if (summary.length === 0) return "";
  const rows = summary
    .map(
      (g) => `<tr><td>${t(g.component)}</td><td class="num">${formatBps(g.rateBps)}</td>
<td class="num">${formatPaise(g.taxablePaise)}</td><td class="num">${formatPaise(g.amountPaise)}</td></tr>`,
    )
    .join("");
  return `<h2 style="font-size:12px;margin:12px 0 4px;">Tax summary</h2>
<table class="grid"><thead><tr><th>Tax</th><th class="num">Rate</th><th class="num">Taxable (INR)</th><th class="num">Amount (INR)</th></tr></thead>
<tbody>${rows}</tbody></table>`;
}

function partiesBlock(v: InvoiceDetail): string {
  const seller = `<div class="label">Seller</div>
<div><strong>${t(v.seller.tradeName)}</strong></div>
${v.seller.legalName && v.seller.legalName !== v.seller.tradeName ? `<div class="legal">${t(v.seller.legalName)}</div>` : ""}
<div>${addressLines(v.seller.address)}</div>
<div>GSTIN ${t(v.seller.gstin)} · State ${t(v.seller.stateCode)}</div>`;
  const billing = v.buyer.billingAddress;
  const buyer = `<div class="label">Buyer</div>
<div><strong>${t(v.buyer.name)}</strong></div>
<div>${t(v.buyer.customerType)}</div>
${billing ? `<div>${addressLines(billing)}</div>` : ""}
<div>${v.buyer.gstin ? `GSTIN ${t(v.buyer.gstin)} · ` : ""}State ${t(v.buyer.stateCode ?? "")}</div>`;
  return `<table class="parties"><tr><td>${seller}</td><td>${buyer}</td></tr></table>`;
}

function documentHead(
  title: string,
  number: string,
  date: string,
  extra: [string, string][],
): string {
  const rows = [["Number", number], ["Date", formatIsoDate(date)], ...extra]
    .map(
      ([k, val]) =>
        `<tr><th style="width:30%;text-align:left;color:#52606d;font-weight:normal;">${t(k)}</th><td>${t(val)}</td></tr>`,
    )
    .join("");
  return `<h1>${t(title)}</h1><table style="margin-bottom:8px;"><tbody>${rows}</tbody></table>`;
}

function page(title: string, body: string, draft: boolean): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${t(title)}</title><style>${STYLE}</style></head>
<body>
${watermark(draft)}
<header class="brand"><div class="trade">${t(title)}</div></header>
${body}
</body></html>`;
}

/** The invoice document: title, parties, lines, tax summary and totals. Draft while production invoicing is off. */
export function invoiceHtml(v: InvoiceDetail): string {
  const notice = v.draft
    ? `<p class="notice">Draft for review. This is not a tax invoice; figures are estimates until the rules are approved.</p>`
    : "";
  const body = `${documentHead(v.documentTitle, v.number, v.invoiceDate, [
    ["Booking", v.booking.number],
    ["Supply", v.supplyModel],
    ["Place of supply (state)", v.placeOfSupplyStateCode],
  ])}
${notice}
${partiesBlock(v)}
<div style="margin-top:12px;">${linesTable(v.lines)}</div>
${taxSummaryTable(v.taxSummary)}
<table style="margin-top:10px;"><tbody>
<tr class="total"><td style="width:70%;text-align:right;">Taxable value (INR)</td><td class="num">${formatPaise(v.totals.taxablePaise)}</td></tr>
<tr class="total"><td style="text-align:right;">Tax (INR)</td><td class="num">${formatPaise(v.totals.taxPaise)}</td></tr>
<tr class="total"><td style="text-align:right;">Total (INR)</td><td class="num">${formatPaise(v.totals.totalPaise)}</td></tr>
</tbody></table>`;
  return page(v.documentTitle, body, v.draft);
}

/** The credit note: the original invoice number, the reason and the credited lines and totals. */
export function creditNoteHtml(invoice: InvoiceDetail, n: CreditNote): string {
  const draft = creditNoteIsDraft(n.number);
  const title = draft ? "Draft credit note — not a tax document" : "Credit note";
  const body = `${documentHead(title, n.number, n.noteDate, [
    ["Original invoice", invoice.number],
    ["Invoice date", formatIsoDate(invoice.invoiceDate)],
    ["Kind", n.kind === "FULL" ? "Full" : "Partial"],
    ["Reason", n.reason],
  ])}
${partiesBlock(invoice)}
<div style="margin-top:12px;">${linesTable(n.lines)}</div>
${taxSummaryTable(n.taxSummary)}
<table style="margin-top:10px;"><tbody>
<tr class="total"><td style="width:70%;text-align:right;">Taxable value credited (INR)</td><td class="num">${formatPaise(n.totals.taxablePaise)}</td></tr>
<tr class="total"><td style="text-align:right;">Tax credited (INR)</td><td class="num">${formatPaise(n.totals.taxPaise)}</td></tr>
<tr class="total"><td style="text-align:right;">Total credited (INR)</td><td class="num">${formatPaise(n.totals.totalPaise)}</td></tr>
</tbody></table>`;
  return page(title, body, draft);
}

/** Footer: document number and page count. No watermark text here (it is on the page body). */
export function documentFooter(number: string, title: string): string {
  return `<div style="font-family: Helvetica, Arial, sans-serif; font-size: 8px; color: #52606d; width: 100%; padding: 0 15mm; box-sizing: border-box; display: flex; justify-content: space-between;"><span>${t(number)} · ${t(title)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`;
}

/** Empty Chromium header: the documents print no header of their own. */
export const DOCUMENT_HEADER_TEMPLATE = `<span></span>`;

/** Download file name from a document number: `DINV/2026-27/0001` → `invoice-DINV-2026-27-0001.pdf`. */
export function documentFileName(kind: "invoice" | "credit-note", number: string): string {
  return `${kind}-${number.replace(/[^A-Za-z0-9-]/g, "-")}.pdf`;
}
