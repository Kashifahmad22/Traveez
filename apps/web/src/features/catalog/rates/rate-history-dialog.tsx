import type { HotelRate } from "@ghar/contracts";
import { useQuery } from "@tanstack/react-query";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { formatDate } from "@/lib/format-date";
import { hotelRatesApi } from "../api/hotel-rates-api";
import { MEAL_PLAN_LABELS } from "../labels";
import { catalogKeys } from "../query-keys";
import {
  AmountText,
  RATE_STATUS_LABELS,
  RATE_STATUS_TONE,
  ValidityText,
  WeekdayChips,
} from "./rate-display";

/** The revision chain of one rate, oldest first, with each row's status and the reason it ended. */
export function RateHistoryDialog({ row, onClose }: { row: HotelRate; onClose: () => void }) {
  const history = useQuery({
    queryKey: catalogKeys.hotelRates.rateHistory(row.id),
    queryFn: ({ signal }) => hotelRatesApi.rates.history(row.id, signal),
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Rate history: ${row.roomCategory.name}, ${MEAL_PLAN_LABELS[row.mealPlan]}`}
      description={`Season ${row.seasonName}. Oldest first.`}
      size="lg"
    >
      {history.isPending ? <LoadingState label="Loading rate history" /> : null}
      {history.isError ? (
        <ApiErrorView error={history.error} onRetry={() => void history.refetch()} />
      ) : null}
      {history.isSuccess ? (
        <ol className="space-y-3">
          {history.data.items.map((item, index) => (
            <li key={item.id} className="space-y-2 rounded-md border border-border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">Version {index + 1}</span>
                <Badge tone={RATE_STATUS_TONE[item.status]}>
                  {RATE_STATUS_LABELS[item.status]}
                </Badge>
              </div>
              <p>
                <ValidityText from={item.validFrom} to={item.validTo} />, {item.seasonName}
              </p>
              <WeekdayChips days={item.days} />
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
                <dt className="text-muted-foreground">Single</dt>
                <dd>
                  <AmountText currency={item.currency} amountMinor={item.singleMinor} />
                </dd>
                <dt className="text-muted-foreground">Double</dt>
                <dd>
                  <AmountText currency={item.currency} amountMinor={item.doubleMinor} />
                </dd>
                <dt className="text-muted-foreground">Extra adult</dt>
                <dd>
                  <AmountText currency={item.currency} amountMinor={item.extraAdultMinor} />
                </dd>
                <dt className="text-muted-foreground">Child with bed</dt>
                <dd>
                  <AmountText currency={item.currency} amountMinor={item.childWithBedMinor} />
                </dd>
                <dt className="text-muted-foreground">Child without bed</dt>
                <dd>
                  <AmountText currency={item.currency} amountMinor={item.childNoBedMinor} />
                </dd>
              </dl>
              <p className="text-muted-foreground">
                Created by {item.createdBy.name} on {formatDate(item.createdAt)}
                {item.endReason ? `. Ended: ${item.endReason}` : ""}
              </p>
            </li>
          ))}
        </ol>
      ) : null}
    </Dialog>
  );
}
