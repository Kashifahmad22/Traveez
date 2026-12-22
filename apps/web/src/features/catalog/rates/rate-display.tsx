import type { HotelRate } from "@ghar/contracts";
import { formatMoney } from "@/features/quotations/money";
import type { BadgeTone } from "@/components/ui/badge";
import { formatCalendarDate } from "@/lib/format-date";
import { WEEKDAY_CHIPS } from "./rate-plan";

export const RATE_STATUS_LABELS: Record<HotelRate["status"], string> = {
  ACTIVE: "Active",
  SUPERSEDED: "Superseded",
  RETIRED: "Retired",
};

export const RATE_STATUS_TONE: Record<HotelRate["status"], BadgeTone> = {
  ACTIVE: "success",
  SUPERSEDED: "neutral",
  RETIRED: "danger",
};

/** Seven chips, Mon to Sun; the days the rate applies to are filled. Read-only. */
export function WeekdayChips({ days }: { days: readonly number[] }) {
  const summary = WEEKDAY_CHIPS.filter((d) => days.includes(d.iso))
    .map((d) => d.long)
    .join(", ");
  return (
    <ul className="flex flex-wrap gap-1" aria-label={`Applies on: ${summary}`}>
      {WEEKDAY_CHIPS.map((day) => {
        const on = days.includes(day.iso);
        return (
          <li
            key={day.iso}
            className={`rounded-full px-2 py-0.5 text-xs ${on ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {day.label}
          </li>
        );
      })}
    </ul>
  );
}

/** A money value as the API sent it, or "Not offered" for null. */
export function AmountText({
  currency,
  amountMinor,
}: {
  currency: HotelRate["currency"];
  amountMinor: string | null;
}) {
  if (amountMinor === null) return <span className="text-muted-foreground">Not offered</span>;
  return <>{formatMoney({ currency, amountMinor })}</>;
}

export function ValidityText({ from, to }: { from: string; to: string }) {
  return (
    <>
      {formatCalendarDate(from)} to {formatCalendarDate(to)}
    </>
  );
}
