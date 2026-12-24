/**
 * HTML of a payment receipt (FIN-001-BE, D-079). A pure function of the frozen receipt snapshot and nothing
 * else: the PDF never reads the live booking, customer or organisation, so a later rename changes nothing.
 * It is a payment receipt, never a GST tax invoice: no GSTIN, address, registration or tax figure appears.
 * Every value passes through the quotation template's `escapeHtml` (the same escape as the quotation PDF).
 */
import type { PaymentMethod, ReceiptSnapshot } from "@ghar/contracts";
import { escapeHtml } from "../quotations/quotation-pdf-template";
import { formatBps, formatIsoDate, formatPaise } from "../quotations/quotation-pdf-format";
import { kolkataToday } from "../quotations/quotation-lock";

const METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: "Cash",
  BANK_TRANSFER: "Bank transfer",
  UPI: "UPI",
  CARD: "Card",
  CHEQUE: "Cheque",
  OTHER: "Other",
};

const t = (value: string | null | undefined): string =>
  value === null || value === undefined ? "" : escapeHtml(value);

function line(label: string, value: string | null): string {
  if (value === null || value.trim() === "") return "";
  return `<tr><th>${t(label)}</th><td>${t(value)}</td></tr>`;
}

/**
 * The amount rows and TCS notices of a receipt. A receipt without a snapshot TCS (before FIN-007, or a non-TCS
 * booking) keeps the plain "Amount received" row. A TCS receipt shows the package amount, the TCS collected at
 * its rate and the total received (amount + TCS), or, when no rule applied on the date, the amount and a notice.
 */
function amountRowsOf(s: ReceiptSnapshot): { rows: string; notices: string } {
  const amountRow = (label: string, value: string, cls?: string) =>
    `<tr><th>${t(label)}</th><td${cls === undefined ? "" : ` class="${cls}"`}>${t(formatPaise(value))}</td></tr>`;
  if (s.tcs === undefined) {
    return { rows: amountRow("Amount received (INR)", s.amountPaise, "amount"), notices: "" };
  }
  if (s.tcs.status === "RULE_NOT_CONFIGURED") {
    return {
      rows: amountRow("Package amount", s.amountPaise),
      notices: `<p class="notice">TCS: rule not configured for this date</p>`,
    };
  }
  const total = (BigInt(s.amountPaise) + BigInt(s.tcs.tcsPaise)).toString();
  return {
    rows:
      amountRow("Package amount", s.amountPaise) +
      amountRow(`TCS collected (${formatBps(s.tcs.rateBps)})`, s.tcs.tcsPaise) +
      amountRow("Total received", total, "amount"),
    notices: s.tcs.estimate
      ? `<p class="notice">TCS rate provisional, pending CA confirmation.</p>`
      : "",
  };
}

/** The complete, self-contained HTML document of one receipt (A4 print, no script, no external URL). */
export function receiptHtml(s: ReceiptSnapshot): string {
  const o = s.organization;
  const legal =
    o.legalName.trim() !== "" && o.legalName !== o.tradeName
      ? `<div class="legal">${t(o.legalName)}</div>`
      : "";
  const issued = formatIsoDate(kolkataToday(new Date(s.issuedAt)));
  const amounts = amountRowsOf(s);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Payment receipt ${t(s.receiptNumber)}</title>
<style>
@page { size: A4; }
body { font-family: Helvetica, Arial, sans-serif; color: #1f2933; font-size: 12px; line-height: 1.45; margin: 0; }
h1 { font-size: 22px; margin: 14px 0 4px; letter-spacing: 0.5px; }
header.brand { border-bottom: 2px solid #1f4e79; padding-bottom: 8px; }
.trade { font-size: 18px; font-weight: bold; color: #1f4e79; }
.legal { font-size: 10px; color: #52606d; }
.notice { margin: 14px 0; padding: 8px 10px; border: 1px solid #c9d1db; background: #f5f7fa; }
table { border-collapse: collapse; width: 100%; }
table.details th, table.details td { border-bottom: 1px solid #d9dee5; padding: 6px 8px; text-align: left; vertical-align: top; }
table.details th { width: 32%; color: #52606d; font-weight: normal; }
.amount { font-size: 16px; font-weight: bold; }
</style></head>
<body>
<header class="brand"><div class="trade">${t(o.tradeName ?? o.legalName)}</div>${legal}</header>
<h1>Payment receipt</h1>
<p class="notice">This is a payment receipt, not a tax invoice.</p>
${amounts.notices}
<table class="details"><tbody>
${line("Receipt number", s.receiptNumber)}
${line("Issued on", issued)}
${line("Received on", formatIsoDate(s.receivedOn))}
${line("Booking", s.bookingNumber)}
${line("Received from", s.customerName)}
${amounts.rows}
${line("Payment method", METHOD_LABELS[s.method])}
${line("Reference", s.reference)}
${line("Recorded by", s.recordedByName)}
</tbody></table>
</body></html>`;
}

/** Footer: the receipt number and the page count (the header is empty). Values escaped. */
export function receiptFooter(s: ReceiptSnapshot): string {
  return `<div style="font-family: Helvetica, Arial, sans-serif; font-size: 8px; color: #52606d; width: 100%; padding: 0 15mm; box-sizing: border-box; display: flex; justify-content: space-between;"><span>${t(s.receiptNumber)} · Payment receipt, not a tax invoice</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`;
}

/** Empty Chromium header: the receipt prints no header of its own. */
export const RECEIPT_HEADER_TEMPLATE = `<span></span>`;

/** Download file name: the receipt number is `R-<year>-<seq>`, so it is safe in a header. */
export function receiptFileName(receiptNumber: string): string {
  return `receipt-${receiptNumber}.pdf`;
}
