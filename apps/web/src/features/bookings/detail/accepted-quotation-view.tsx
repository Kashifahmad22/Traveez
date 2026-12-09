import type { BookingDetail, ItineraryDay, ItineraryItem } from "@ghar/contracts";
import type { ReactNode } from "react";
import { formatCalendarDate } from "@/lib/format-date";
import { ESTIMATE_NOTICE, LINE_CATEGORY_LABELS } from "@/features/quotations/labels";
import { formatPaiseInr } from "@/features/quotations/money";

const NOT_SET = "Not set";

function humanize(code: string): string {
  const text = code.replace(/_/g, " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** One itinerary item as text. Only customer-facing fields: the view is cost-free by contract. */
function itemLines(item: ItineraryItem): { title: string; detail?: string | undefined } {
  switch (item.kind) {
    case "HOTEL_STAY":
      return {
        title: `${item.hotel.name}, ${item.hotel.city}`,
        detail: [
          `${item.nights} ${item.nights === 1 ? "night" : "nights"}`,
          `${item.rooms} ${item.rooms === 1 ? "room" : "rooms"}`,
          item.mealPlan ? `Meal plan: ${humanize(item.mealPlan)}` : null,
          item.roomDescription,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    case "VEHICLE":
      return { title: item.vehicle.name, detail: item.description ?? undefined };
    case "ACTIVITY":
      return { title: item.title, detail: item.description ?? undefined };
    case "NOTE":
      return { title: item.description };
  }
}

function DayCard({ day }: { day: ItineraryDay }) {
  return (
    <li className="space-y-2 rounded-md border border-border bg-surface p-3">
      <h4 className="text-sm font-medium text-foreground">
        Day {day.dayNo}
        {day.date ? ` · ${formatCalendarDate(day.date)}` : ""} · {day.title}
      </h4>
      {day.overnightCity ? (
        <p className="text-xs text-muted-foreground">Overnight: {day.overnightCity}</p>
      ) : null}
      {day.description ? <p className="whitespace-pre-line text-sm">{day.description}</p> : null}
      {day.items.length > 0 ? (
        <ul className="list-inside list-disc space-y-1 text-sm">
          {day.items.map((item) => {
            const line = itemLines(item);
            return (
              <li key={item.id}>
                {line.title}
                {line.detail ? (
                  <span className="text-muted-foreground"> — {line.detail}</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </li>
  );
}

function Block({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</h3>
      <div className="text-sm text-foreground">{children}</div>
    </div>
  );
}

function TextOrNotSet({ text }: { text: string | null }) {
  return text ? (
    <span className="whitespace-pre-line">{text}</span>
  ) : (
    <span className="text-muted-foreground">{NOT_SET}</span>
  );
}

function ListOrNotSet({ items }: { items: string[] }) {
  if (items.length === 0) return <span className="text-muted-foreground">{NOT_SET}</span>;
  return (
    <ul className="list-inside list-disc space-y-0.5">
      {items.map((item, index) => (
        <li key={`${index}-${item}`}>{item}</li>
      ))}
    </ul>
  );
}

/**
 * The quotation version that was accepted, as the customer saw it: trip, days, inclusions, terms and the
 * pricing exactly as stored at conversion. Read-only; every amount is shown as returned, never recalculated.
 * The OPERATIONAL audience (D-078 review) has no pricing and no payment terms: those parts are not shown.
 */
export function AcceptedQuotationView({ accepted }: { accepted: BookingDetail["accepted"] }) {
  const { itinerary } = accepted;
  const pricing = "pricing" in accepted ? accepted.pricing : null;
  const paymentTerms = "paymentTermsText" in accepted ? accepted.paymentTermsText : undefined;
  return (
    <div className="space-y-6">
      <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
        <Block label="Quotation">
          {accepted.number}, version {accepted.versionNo}
        </Block>
        <Block label="Quote date">{formatCalendarDate(accepted.quoteDate)}</Block>
        <Block label="Trip">{itinerary.title}</Block>
        <Block label="Destinations">
          {itinerary.destinations.length > 0 ? itinerary.destinations.join(", ") : NOT_SET}
        </Block>
        <Block label="Travel dates">
          {itinerary.travelStart && itinerary.travelEnd
            ? `${formatCalendarDate(itinerary.travelStart)} to ${formatCalendarDate(itinerary.travelEnd)}`
            : NOT_SET}
        </Block>
        <Block label="Valid until">
          {accepted.validUntil ? formatCalendarDate(accepted.validUntil) : "No validity date"}
        </Block>
      </dl>

      {itinerary.days.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-foreground">Itinerary</h3>
          <ol className="space-y-3">
            {itinerary.days.map((day) => (
              <DayCard key={day.id} day={day} />
            ))}
          </ol>
        </div>
      ) : null}

      <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
        <Block label="Inclusions">
          <ListOrNotSet items={accepted.inclusions} />
        </Block>
        <Block label="Exclusions">
          <ListOrNotSet items={accepted.exclusions} />
        </Block>
        <Block label="Terms">
          <TextOrNotSet text={accepted.termsText} />
        </Block>
        {paymentTerms !== undefined ? (
          <Block label="Payment terms">
            <TextOrNotSet text={paymentTerms} />
          </Block>
        ) : null}
        <Block label="Notes to customer">
          <TextOrNotSet text={accepted.notesToCustomer} />
        </Block>
      </dl>

      {pricing === null ? (
        <p className="text-sm text-muted-foreground">
          Prices and payment terms are not shown for your role.
        </p>
      ) : (
        <div className="space-y-3">
          <h3 className="text-sm font-medium text-foreground">Pricing</h3>
          {pricing.estimate ? (
            <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{ESTIMATE_NOTICE}</p>
          ) : null}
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
                    Amount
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
                    <td className="py-2 pr-3">{formatPaiseInr(line.sellExTaxPaise)}</td>
                    <td className="py-2 pr-3">{formatPaiseInr(line.customerTaxPaise)}</td>
                    <td className="py-2 pr-3 font-medium">{formatPaiseInr(line.totalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pricing.taxSummary.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="mb-1 text-left text-sm font-medium text-foreground">
                  Tax
                </caption>
                <thead className="text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1 pr-3">
                      Component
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
                  {pricing.taxSummary.map((row, index) => (
                    <tr
                      key={`${row.component}-${row.ruleCode}-${index}`}
                      className="border-t border-border"
                    >
                      <td className="py-1 pr-3">{row.component}</td>
                      <td className="py-1 pr-3">{formatPaiseInr(row.taxablePaise)}</td>
                      <td className="py-1 pr-3">{formatPaiseInr(row.amountPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <dl className="grid gap-2 sm:grid-cols-2">
            <TotalRow label="Amount before tax" value={pricing.totals.sellExTaxPaise} />
            <TotalRow label="Tax" value={pricing.totals.customerTaxPaise} />
            <TotalRow label="Grand total" value={pricing.totals.grandTotalPaise} strong />
          </dl>
        </div>
      )}
    </div>
  );
}

function TotalRow({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className="flex justify-between gap-3 border-b border-border py-1 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={strong ? "font-semibold text-foreground" : "font-medium text-foreground"}>
        {formatPaiseInr(value)}
      </dd>
    </div>
  );
}
