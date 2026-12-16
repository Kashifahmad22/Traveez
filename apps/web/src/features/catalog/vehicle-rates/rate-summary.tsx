import type { TransportRate } from "@ghar/contracts";
import { formatMoney } from "@/features/quotations/money";
import { AmountText } from "../rates/rate-display";
import { BASIS_UNIT, CHARGE_BASIS_LABELS, CHARGE_TYPE_LABELS } from "./rate-plan";

/** The km terms of a rate as text, or "None". Numbers and money are the API's values, shown as they are. */
export function kmTerms(row: TransportRate): string {
  const terms: string[] = [];
  if (row.includedKm !== null) terms.push(`${row.includedKm} km included`);
  if (row.extraKmMinor !== null) {
    terms.push(
      `extra km ${formatMoney({ currency: row.currency, amountMinor: row.extraKmMinor })}`,
    );
  }
  if (row.minKmPerDay !== null) terms.push(`minimum ${row.minKmPerDay} km per day`);
  return terms.length > 0 ? terms.join(", ") : "None";
}

/** One charge as "Driver allowance, ₹300.00 per day", or "Toll, at actuals". */
export function ChargeText({
  row,
  currency,
}: {
  row: TransportRate["charges"][number];
  currency: TransportRate["currency"];
}) {
  const name = row.type === "OTHER" ? (row.label ?? "Other") : CHARGE_TYPE_LABELS[row.type];
  if (row.amountMinor === null) return <>{name}, at actuals</>;
  return (
    <>
      {name}, {formatMoney({ currency, amountMinor: row.amountMinor })}{" "}
      {CHARGE_BASIS_LABELS[row.basis].toLowerCase()}
    </>
  );
}

/** The rate's amount with what it is charged on, for example "₹3,500.00 per day". */
export function RateAmount({ row }: { row: TransportRate }) {
  return (
    <>
      <AmountText currency={row.currency} amountMinor={row.amountMinor} /> {BASIS_UNIT[row.basis]}
    </>
  );
}
