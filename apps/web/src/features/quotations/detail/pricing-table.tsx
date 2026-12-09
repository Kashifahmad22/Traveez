import type {
  CostingWithMarginsPricingView,
  QuotationVersion,
  SalesPricingView,
} from "@ghar/contracts";
import { formatBps, formatMoney, formatPaiseInr } from "../money";
import { ESTIMATE_NOTICE, LINE_CATEGORY_LABELS, PRICING_WARNING_LABELS } from "../labels";

const NOT_PRICED = "Not priced yet.";
const EMPTY = "—";

type Version = QuotationVersion;

/** Read-only pricing of one version, exactly as returned. SALES never receives cost fields to render. */
export function PricingTable({ version }: { version: Version }) {
  if (version.audience === "COSTING") {
    return <CostingPricing version={version} />;
  }
  return <SalesPricing version={version} />;
}

function Totals({ rows }: { rows: { label: string; value: string }[] }) {
  return (
    <dl className="grid gap-2 sm:grid-cols-2">
      {rows.map((row) => (
        <div
          key={row.label}
          className="flex justify-between gap-3 border-b border-border py-1 text-sm"
        >
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="font-medium text-foreground">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function TaxSummary({
  rows,
}: {
  rows: {
    component: string;
    ruleCode: string;
    rateBps: number;
    taxablePaise: string;
    amountPaise: string;
  }[];
}) {
  if (rows.length === 0) return null;
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-medium text-foreground">Tax</h4>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-muted-foreground">
            <tr>
              <th scope="col" className="py-1 pr-3">
                Component
              </th>
              <th scope="col" className="py-1 pr-3">
                Rate
              </th>
              <th scope="col" className="py-1 pr-3">
                Taxable
              </th>
              <th scope="col" className="py-1 pr-3">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={`${row.component}-${row.ruleCode}-${i}`} className="border-t border-border">
                <td className="py-1 pr-3">{row.component}</td>
                <td className="py-1 pr-3">{formatBps(row.rateBps)}</td>
                <td className="py-1 pr-3">{formatPaiseInr(row.taxablePaise)}</td>
                <td className="py-1 pr-3">{formatPaiseInr(row.amountPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function EstimateNote({ estimate }: { estimate: boolean }) {
  if (!estimate) return null;
  return <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{ESTIMATE_NOTICE}</p>;
}

function SalesPricing({ version }: { version: Version & { audience: "SALES" } }) {
  const pricing: SalesPricingView | null = version.pricing;
  if (!pricing) return <p className="text-sm text-muted-foreground">{NOT_PRICED}</p>;
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-muted-foreground">
            <tr>
              <th scope="col" className="py-1 pr-3">
                Item
              </th>
              <th scope="col" className="py-1 pr-3">
                Qty
              </th>
              <th scope="col" className="py-1 pr-3">
                List price
              </th>
              <th scope="col" className="py-1 pr-3">
                Line discount
              </th>
              <th scope="col" className="py-1 pr-3">
                Quote discount
              </th>
              <th scope="col" className="py-1 pr-3">
                Ex tax
              </th>
              <th scope="col" className="py-1 pr-3">
                Tax
              </th>
              <th scope="col" className="py-1 pr-3">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {pricing.lines.map((line) => (
              <tr key={line.id} className="border-t border-border align-top">
                <td className="py-2 pr-3">
                  <span className="block text-foreground">{line.description}</span>
                  <span className="text-xs text-muted-foreground">
                    {LINE_CATEGORY_LABELS[line.category] ?? line.category}
                  </span>
                </td>
                <td className="py-2 pr-3">{line.quantity}</td>
                <td className="py-2 pr-3">{formatPaiseInr(line.listPricePaise)}</td>
                <td className="py-2 pr-3">{formatPaiseInr(line.lineDiscountPaise)}</td>
                <td className="py-2 pr-3">{formatPaiseInr(line.quoteDiscountPaise)}</td>
                <td className="py-2 pr-3">{formatPaiseInr(line.sellExTaxPaise)}</td>
                <td className="py-2 pr-3">{formatPaiseInr(line.customerTaxPaise)}</td>
                <td className="py-2 pr-3 font-medium">{formatPaiseInr(line.totalPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <TaxSummary rows={pricing.taxSummary} />
      <Totals
        rows={[
          { label: "List price", value: formatPaiseInr(pricing.totals.listPricePaise) },
          { label: "Discount", value: formatPaiseInr(pricing.totals.discountPaise) },
          { label: "Selling price (ex tax)", value: formatPaiseInr(pricing.totals.sellExTaxPaise) },
          { label: "Tax", value: formatPaiseInr(pricing.totals.customerTaxPaise) },
          { label: "Grand total", value: formatPaiseInr(pricing.totals.grandTotalPaise) },
        ]}
      />
      <EstimateNote estimate={pricing.estimate} />
    </div>
  );
}

function CostingPricing({ version }: { version: Version & { audience: "COSTING" } }) {
  const pricing: CostingWithMarginsPricingView | null = version.pricing;
  if (!pricing) return <p className="text-sm text-muted-foreground">{NOT_PRICED}</p>;
  const inputById = new Map(version.lines.map((line) => [line.id, line.pricingInput]));
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-muted-foreground">
            <tr>
              <th scope="col" className="py-1 pr-3">
                Item
              </th>
              <th scope="col" className="py-1 pr-3">
                Qty
              </th>
              <th scope="col" className="py-1 pr-3">
                Unit cost
              </th>
              <th scope="col" className="py-1 pr-3">
                Cost
              </th>
              <th scope="col" className="py-1 pr-3">
                Supplier tax in cost
              </th>
              <th scope="col" className="py-1 pr-3">
                Potential ITC
              </th>
              <th scope="col" className="py-1 pr-3">
                Landed cost
              </th>
              <th scope="col" className="py-1 pr-3">
                Markup
              </th>
              <th scope="col" className="py-1 pr-3">
                Ex tax
              </th>
              <th scope="col" className="py-1 pr-3">
                Margin
              </th>
              <th scope="col" className="py-1 pr-3">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {pricing.lines.map((line) => {
              const input = inputById.get(line.id) ?? null;
              return (
                <tr key={line.id} className="border-t border-border align-top">
                  <td className="py-2 pr-3">
                    <span className="block text-foreground">{line.description}</span>
                    <span className="text-xs text-muted-foreground">
                      {LINE_CATEGORY_LABELS[line.category] ?? line.category}
                      {input?.supplierTaxRuleCode
                        ? ` · supplier rule ${input.supplierTaxRuleCode}`
                        : ""}
                    </span>
                  </td>
                  <td className="py-2 pr-3">{line.quantity}</td>
                  <td className="py-2 pr-3">
                    {formatMoney({ currency: line.costCurrency, amountMinor: line.unitCostMinor })}
                  </td>
                  <td className="py-2 pr-3">{formatPaiseInr(line.netCostPaise)}</td>
                  <td className="py-2 pr-3">{formatPaiseInr(line.supplierTaxInLandedCostPaise)}</td>
                  <td className="py-2 pr-3">{formatPaiseInr(line.potentialItcPaise)}</td>
                  <td className="py-2 pr-3">{formatPaiseInr(line.landedCostPaise)}</td>
                  <td className="py-2 pr-3">
                    {formatPaiseInr(line.markupPaise)}
                    <span className="block text-xs text-muted-foreground">
                      {line.markupBps === null ? EMPTY : formatBps(line.markupBps)}
                    </span>
                  </td>
                  <td className="py-2 pr-3">{formatPaiseInr(line.sellExTaxPaise)}</td>
                  <td className="py-2 pr-3">
                    {formatPaiseInr(line.marginPaise)}
                    <span className="block text-xs text-muted-foreground">
                      {line.marginBps === null ? EMPTY : formatBps(line.marginBps)}
                    </span>
                  </td>
                  <td className="py-2 pr-3 font-medium">{formatPaiseInr(line.totalPaise)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <TaxSummary rows={pricing.taxSummary} />
      <Totals
        rows={[
          { label: "List price", value: formatPaiseInr(pricing.totals.listPricePaise) },
          { label: "Discount", value: formatPaiseInr(pricing.totals.discountPaise) },
          { label: "Selling price (ex tax)", value: formatPaiseInr(pricing.totals.sellExTaxPaise) },
          { label: "Tax", value: formatPaiseInr(pricing.totals.customerTaxPaise) },
          { label: "Grand total", value: formatPaiseInr(pricing.totals.grandTotalPaise) },
          { label: "Landed cost", value: formatPaiseInr(pricing.totals.landedCostPaise) },
          { label: "Net cost", value: formatPaiseInr(pricing.totals.netCostPaise) },
          {
            label: "Supplier tax in cost",
            value: formatPaiseInr(pricing.totals.supplierTaxInLandedCostPaise),
          },
          { label: "Potential ITC", value: formatPaiseInr(pricing.totals.potentialItcPaise) },
          { label: "Markup", value: formatPaiseInr(pricing.totals.markupPaise) },
          { label: "Margin", value: formatPaiseInr(pricing.totals.marginPaise) },
        ]}
      />
      {pricing.warnings.length > 0 ? (
        <ul className="list-inside list-disc space-y-1 text-sm text-amber-900">
          {pricing.warnings.map((w, i) => (
            <li key={`${w.code}-${i}`}>{PRICING_WARNING_LABELS[w.code] ?? "Check this price."}</li>
          ))}
        </ul>
      ) : null}
      <EstimateNote estimate={pricing.estimate} />
    </div>
  );
}
