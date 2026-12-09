/**
 * HTML of the quotation PDF (QUO-002-BE, D-077). Pure functions of the PDF model. Every value that
 * reaches the markup passes through `escapeHtml` (the only place that writes data into HTML); there is
 * no raw HTML from data, no script, no external URL and no link. The page is inline-styled and printed
 * by headless Chromium with JavaScript off (quotation-pdf-renderer.ts). Missing optional values print
 * nothing: no "null" or "undefined" text ever reaches the page.
 */
import type { QuotationPdfModel, PdfDay, PdfItem } from "./quotation-pdf-model";
import { formatBps, formatIsoDate, formatPaise } from "./quotation-pdf-format";

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** The one HTML escape of the template: & < > " ' . */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

/** Escapes a value that may be absent or a number; absent values become the empty string. */
function t(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  return escapeHtml(String(value));
}

/** A labelled line; nothing at all when the value is absent or blank. */
function row(label: string, value: string | null | undefined): string {
  if (value === null || value === undefined || value.trim() === "") return "";
  return `<tr><th>${t(label)}</th><td>${t(value)}</td></tr>`;
}

function textBlock(title: string, body: string | null | undefined): string {
  if (body === null || body === undefined || body.trim() === "") return "";
  return `<section class="block"><h2>${t(title)}</h2><p class="pre">${t(body)}</p></section>`;
}

function listBlock(title: string, items: readonly string[]): string {
  if (items.length === 0) return "";
  return `<section class="block"><h2>${t(title)}</h2><ul>${items
    .map((i) => `<li>${t(i)}</li>`)
    .join("")}</ul></section>`;
}

function travellers(m: QuotationPdfModel): string {
  const parts = [`Adults ${m.trip.adults}`];
  if (m.trip.childAges.length > 0) {
    parts.push(`Children ${m.trip.childAges.length} (ages ${m.trip.childAges.join(", ")})`);
  }
  if (m.trip.infants > 0) parts.push(`Infants ${m.trip.infants}`);
  return parts.join(" · ");
}

/** The validity line: the date when set, otherwise the availability caveat (a row of its own). */
function validityRow(validUntil: string | null): string {
  if (validUntil === null) {
    return `<tr><td colspan="2">${t("Validity: subject to availability at the time of booking")}</td></tr>`;
  }
  return row("Valid until", formatIsoDate(validUntil));
}

function itemHtml(item: PdfItem): string {
  switch (item.kind) {
    case "HOTEL_STAY": {
      const stars = item.starCategory === null ? "" : ` · ${item.starCategory}`;
      const meal = item.mealPlan === null ? "" : ` · Meal plan: ${item.mealPlan}`;
      const room = item.roomDescription ? ` · ${item.roomDescription}` : "";
      return `<li class="item"><strong>Stay: ${t(item.hotelName)}</strong> (${t(item.city)}${t(stars)})<br>${t(item.nights)} night(s), ${t(item.rooms)} room(s)${t(meal)}${t(room)}</li>`;
    }
    case "VEHICLE": {
      const desc = item.description ? `<br>${t(item.description)}` : "";
      return `<li class="item"><strong>Transfer: ${t(item.vehicleName)}</strong> (${t(item.vehicleType)}, ${t(item.seats)} seats)${desc}</li>`;
    }
    case "ACTIVITY": {
      const desc = item.description ? `<br>${t(item.description)}` : "";
      return `<li class="item"><strong>${t(item.title)}</strong>${desc}</li>`;
    }
    case "NOTE":
      return `<li class="item note">${t(item.description)}</li>`;
  }
}

function dayHtml(d: PdfDay): string {
  const date = d.date === null ? "" : ` · ${formatIsoDate(d.date)}`;
  const title = d.title.trim() === "" ? "" : `: ${d.title}`;
  const night = d.overnightCity ? `<p class="night">Overnight: ${t(d.overnightCity)}</p>` : "";
  const desc = d.description ? `<p class="pre">${t(d.description)}</p>` : "";
  const items =
    d.items.length > 0 ? `<ul class="items">${d.items.map(itemHtml).join("")}</ul>` : "";
  return `<article class="day avoid-break"><h3>Day ${t(d.dayNo)}${t(date)}${t(title)}</h3>${night}${desc}${items}</article>`;
}

function pricingHtml(m: QuotationPdfModel): string {
  const p = m.pricing;
  const lines = p.lines
    .map(
      (l) =>
        `<tr><td>${t(l.description)}</td><td class="num">${t(l.quantity)}</td><td class="num">${t(formatPaise(l.sellExTaxPaise))}</td></tr>`,
    )
    .join("");
  const taxRows =
    p.taxSummary.length === 0
      ? ""
      : `<h3>Tax summary</h3><table class="grid"><thead><tr><th>Component</th><th class="num">Rate</th><th class="num">Taxable (INR)</th><th class="num">Tax (INR)</th></tr></thead><tbody>${p.taxSummary
          .map(
            (r) =>
              `<tr><td>${t(r.component)}</td><td class="num">${t(formatBps(r.rateBps))}</td><td class="num">${t(formatPaise(r.taxablePaise))}</td><td class="num">${t(formatPaise(r.amountPaise))}</td></tr>`,
          )
          .join("")}</tbody></table>`;
  const estimate = p.estimate
    ? `<p class="notice">Taxes shown are estimates and may change on the final invoice.</p>`
    : "";
  const tcs = p.tcs.applies
    ? `<p class="notice">TCS applies to this booking${p.tcs.rateBps === null ? "" : ` at ${t(formatBps(p.tcs.rateBps))}`} and is collected on receipt of payment.</p>`
    : "";
  return `<section class="block avoid-break"><h2>Pricing</h2>
<table class="grid"><thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Amount before tax (INR)</th></tr></thead><tbody>${lines}</tbody></table>
<table class="totals"><tbody>
<tr><th>Subtotal before tax (INR)</th><td class="num">${t(formatPaise(p.sellExTaxPaise))}</td></tr>
<tr><th>Taxes (INR)</th><td class="num">${t(formatPaise(p.customerTaxPaise))}</td></tr>
<tr class="grand"><th>Grand total (INR)</th><td class="num">${t(formatPaise(p.grandTotalPaise))}</td></tr>
</tbody></table>
${taxRows}${estimate}${tcs}</section>`;
}

function headerHtml(m: QuotationPdfModel): string {
  const o = m.organization;
  const legal =
    o.legalName.trim() !== "" && o.legalName !== o.tradeName
      ? `<div class="legal">${t(o.legalName)}</div>`
      : "";
  const contacts = [o.contactPhone, o.contactEmail, o.website]
    .filter((v): v is string => v !== null && v.trim() !== "")
    .map((v) => t(v))
    .join(" · ");
  return `<header class="brand"><div><div class="trade">${t(o.tradeName)}</div>${legal}</div><div class="contact">${contacts}</div></header>`;
}

/** The complete, self-contained HTML document of the quotation (A4 print). */
export function renderQuotationHtml(m: QuotationPdfModel): string {
  const trip = m.trip;
  const dates =
    trip.travelStart !== null && trip.travelEnd !== null
      ? `${formatIsoDate(trip.travelStart)} to ${formatIsoDate(trip.travelEnd)}`
      : trip.travelStart !== null
        ? formatIsoDate(trip.travelStart)
        : "";
  const nightsDays =
    trip.nights > 0
      ? `${trip.nights} night(s) / ${trip.nights + 1} day(s)`
      : m.days.length > 0
        ? `${m.days.length} day(s)`
        : "";
  const destinations = trip.destinations.join(", ");
  const phoneRow = m.customerPhone ? `<div>Phone: ${t(m.customerPhone)}</div>` : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Quotation ${t(m.number)} v${t(m.versionNo)}</title>
<style>
@page { size: A4; }
body { font-family: Helvetica, Arial, sans-serif; color: #1f2933; font-size: 11px; line-height: 1.4; margin: 0; }
h1 { font-size: 22px; margin: 0 0 4px; letter-spacing: 0.5px; }
h2 { font-size: 13px; margin: 14px 0 6px; border-bottom: 1px solid #c9d1db; padding-bottom: 3px; }
h3 { font-size: 12px; margin: 10px 0 4px; }
p { margin: 3px 0; }
.pre { white-space: pre-wrap; }
header.brand { display: flex; justify-content: space-between; border-bottom: 2px solid #1f4e79; padding-bottom: 8px; }
.trade { font-size: 18px; font-weight: bold; color: #1f4e79; }
.legal { font-size: 10px; color: #52606d; }
.contact { font-size: 10px; color: #52606d; text-align: right; }
.meta { width: 100%; margin-top: 10px; }
.meta td, .meta th { padding: 2px 6px 2px 0; text-align: left; vertical-align: top; }
.meta th { width: 28%; color: #52606d; font-weight: normal; }
.two { width: 100%; }
.two td { vertical-align: top; width: 50%; padding-right: 12px; }
table { border-collapse: collapse; width: 100%; }
table.grid th, table.grid td { border-bottom: 1px solid #d9dee5; padding: 5px 6px; text-align: left; vertical-align: top; }
table.grid thead th { background: #eef2f7; font-weight: bold; }
td.num, th.num, table.grid td.num, table.grid th.num { text-align: right; white-space: nowrap; }
table.totals { width: 45%; margin-left: auto; margin-top: 8px; }
table.totals th, table.totals td { padding: 3px 6px; text-align: left; }
table.totals td { text-align: right; }
table.totals tr.grand th, table.totals tr.grand td { font-weight: bold; font-size: 12px; border-top: 1px solid #1f2933; }
ul { margin: 4px 0 4px 16px; padding: 0; }
li { margin: 2px 0; }
li.item { margin-bottom: 4px; }
li.note { font-style: italic; color: #52606d; }
p.night { color: #52606d; margin: 2px 0; }
p.notice { font-size: 10px; color: #52606d; margin: 6px 0 0; }
article.day { margin-bottom: 8px; }
.avoid-break { break-inside: avoid; }
</style></head>
<body>
${headerHtml(m)}
<section><h1>Quotation</h1>
<table class="meta">
${row("Quotation number", m.number)}
${row("Version", String(m.versionNo))}
${row("Quote date", formatIsoDate(m.quoteDate))}
${validityRow(m.validUntil)}
</table></section>
<table class="two"><tr>
<td><section class="block"><h2>Prepared for</h2><div><strong>${t(m.customerName)}</strong></div>${phoneRow}</section></td>
<td><section class="block"><h2>Trip</h2>
<div><strong>${t(trip.title)}</strong></div>
${destinations ? `<div>${t(destinations)}</div>` : ""}
${dates ? `<div>Travel dates: ${t(dates)}</div>` : ""}
${nightsDays ? `<div>${t(nightsDays)}</div>` : ""}
<div>Travellers: ${t(travellers(m))}</div>
${trip.summary ? `<p class="pre">${t(trip.summary)}</p>` : ""}
</section></td>
</tr></table>
${m.days.length > 0 ? `<section class="block"><h2>Day-wise itinerary</h2>${m.days.map(dayHtml).join("")}</section>` : ""}
${listBlock("Inclusions", m.inclusions)}
${listBlock("Exclusions", m.exclusions)}
${pricingHtml(m)}
${textBlock("Payment terms", m.paymentTermsText)}
${textBlock("Terms and conditions", m.termsText)}
${textBlock("Notes", m.notesToCustomer)}
</body></html>`;
}

/** The Chromium footer: quotation number, version and page x of y (inline style, no script). */
export function renderQuotationFooter(m: QuotationPdfModel): string {
  return `<div style="font-family: Helvetica, Arial, sans-serif; font-size: 8px; color: #52606d; width: 100%; padding: 0 15mm; box-sizing: border-box; display: flex; justify-content: space-between;"><span>${t(m.number)} · Version ${t(m.versionNo)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`;
}

/** Empty Chromium header (the page prints no header). */
export const QUOTATION_PDF_HEADER_TEMPLATE = `<span></span>`;
