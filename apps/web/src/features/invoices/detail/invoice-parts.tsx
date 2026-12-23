import type { ReactNode } from "react";
import { formatBps, formatPaiseInr } from "@/features/quotations/money";
import { LINE_CATEGORY_LABELS, SUPPLY_MODEL_LABELS } from "@/features/quotations/labels";
import { TYPE_LABELS as CUSTOMER_TYPE_LABELS } from "@/features/customers/labels";
import { formatCalendarDate } from "@/lib/format-date";
import type { InvoiceDetail } from "../api/invoices-api";
import { GST_COMPONENT_LABELS } from "../labels";
import { stateLabel } from "../state-codes";

type Detail = InvoiceDetail;
type Line = Detail["lines"][number];
type TaxRow = Detail["taxSummary"][number];

export function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-lg font-semibold text-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}

function address(a: { line1: string; line2: string | null; city: string; pincode: string }) {
  return [a.line1, a.line2, a.city, a.pincode].filter((p): p is string => !!p).join(", ");
}

/** Seller and buyer blocks, place of supply and supply model: every value as the server returned it. */
export function PartiesBlock({ invoice }: { invoice: Detail }) {
  const { seller, buyer } = invoice;
  return (
    <div className="grid gap-8 md:grid-cols-2">
      <Section id="seller-heading" title="Seller">
        <dl className="space-y-2 text-sm">
          <Row label="Legal name" value={seller.legalName} />
          <Row label="Trade name" value={seller.tradeName} />
          <Row label="GSTIN" value={seller.gstin} />
          <Row label="State" value={stateLabel(seller.stateCode)} />
          <Row label="Address" value={address(seller.address)} />
        </dl>
      </Section>
      <Section id="buyer-heading" title="Buyer">
        <dl className="space-y-2 text-sm">
          <Row label="Name" value={buyer.name} />
          <Row label="Customer type" value={CUSTOMER_TYPE_LABELS[buyer.customerType]} />
          <Row label="GSTIN" value={buyer.gstin ?? "—"} />
          <Row label="State" value={stateLabel(buyer.stateCode)} />
          <Row
            label="Billing address"
            value={buyer.billingAddress ? address(buyer.billingAddress) : "—"}
          />
        </dl>
        <dl className="mt-4 space-y-2 text-sm">
          <Row label="Place of supply" value={stateLabel(invoice.placeOfSupplyStateCode)} />
          <Row
            label="Supply model"
            value={SUPPLY_MODEL_LABELS[invoice.supplyModel] ?? invoice.supplyModel}
          />
          <Row label="Invoice date" value={formatCalendarDate(invoice.invoiceDate)} />
        </dl>
      </Section>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[9rem_1fr] gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}

function taxCell(tax: Line["tax"]) {
  if (tax.length === 0) return "—";
  return tax.map((t) => (
    <div key={`${t.component}-${t.rateBps}`}>
      {GST_COMPONENT_LABELS[t.component] ?? t.component} {formatBps(t.rateBps)}{" "}
      {formatPaiseInr(t.amountPaise)}
    </div>
  ));
}

/** Invoice lines, copied from the stored quotation pricing. */
export function LinesTable({ lines }: { lines: Line[] }) {
  return (
    <div className="overflow-x-auto">
      <table aria-labelledby="lines-heading" className="w-full text-left text-sm">
        <thead className="border-b border-border text-muted-foreground">
          <tr>
            <th scope="col" className="py-2 pr-3 font-medium">
              No.
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Description
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              SAC
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">
              Qty
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">
              Taxable (₹)
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Tax
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Total (₹)
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.lineNo} className="border-b border-border align-top">
              <td className="py-2 pr-3">{line.lineNo}</td>
              <td className="py-2 pr-3">
                <div>{line.description}</div>
                <div className="text-xs text-muted-foreground">
                  {LINE_CATEGORY_LABELS[line.category] ?? line.category}
                </div>
              </td>
              <td className="py-2 pr-3">{line.sac ?? "—"}</td>
              <td className="py-2 pr-3 text-right">{line.quantity}</td>
              <td className="py-2 pr-3 text-right">{formatPaiseInr(line.taxablePaise)}</td>
              <td className="py-2 pr-3">{taxCell(line.tax)}</td>
              <td className="py-2 text-right">{formatPaiseInr(line.totalPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Tax summary by component and rate, as stored. */
export function TaxSummaryTable({ rows }: { rows: TaxRow[] }) {
  if (rows.length === 0)
    return <p className="text-sm text-muted-foreground">No tax on this invoice.</p>;
  return (
    <div className="overflow-x-auto">
      <table aria-labelledby="tax-summary-heading" className="w-full text-left text-sm">
        <thead className="border-b border-border text-muted-foreground">
          <tr>
            <th scope="col" className="py-2 pr-3 font-medium">
              Component
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">
              Rate
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">
              Taxable (₹)
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Amount (₹)
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.component}-${row.rateBps}`} className="border-b border-border">
              <td className="py-2 pr-3">{GST_COMPONENT_LABELS[row.component] ?? row.component}</td>
              <td className="py-2 pr-3 text-right">{formatBps(row.rateBps)}</td>
              <td className="py-2 pr-3 text-right">{formatPaiseInr(row.taxablePaise)}</td>
              <td className="py-2 text-right">{formatPaiseInr(row.amountPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
