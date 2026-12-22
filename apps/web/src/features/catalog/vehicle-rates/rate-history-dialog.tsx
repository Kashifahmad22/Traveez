import type { TransportRate } from "@ghar/contracts";
import { useQuery } from "@tanstack/react-query";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { formatDate } from "@/lib/format-date";
import { transportRatesApi } from "../api/transport-rates-api";
import { catalogKeys } from "../query-keys";
import {
  RATE_STATUS_LABELS,
  RATE_STATUS_TONE,
  ValidityText,
  WeekdayChips,
} from "../rates/rate-display";
import { ChargeText, RateAmount, kmTerms } from "./rate-summary";
import { BASIS_LABELS } from "./rate-plan";

/** The revision chain of one transport rate, oldest first, with each row's status and the reason it ended. */
export function RateHistoryDialog({ row, onClose }: { row: TransportRate; onClose: () => void }) {
  const history = useQuery({
    queryKey: catalogKeys.vehicleRates.rateHistory(row.id),
    queryFn: ({ signal }) => transportRatesApi.rates.history(row.id, signal),
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Rate history: ${row.name}, ${BASIS_LABELS[row.basis]}`}
      description="Oldest first."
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
                <ValidityText from={item.validFrom} to={item.validTo} />
                {item.routeFrom !== null && item.routeTo !== null
                  ? `, ${item.routeFrom} to ${item.routeTo}`
                  : ""}
              </p>
              <WeekdayChips days={item.days} />
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
                <dt className="text-muted-foreground">Amount</dt>
                <dd>
                  <RateAmount row={item} />
                </dd>
                <dt className="text-muted-foreground">Km terms</dt>
                <dd>{kmTerms(item)}</dd>
                <dt className="text-muted-foreground">Charges</dt>
                <dd>
                  {item.charges.length === 0
                    ? "None"
                    : item.charges.map((charge, i) => (
                        <span key={`${charge.type}-${i}`} className="block">
                          <ChargeText row={charge} currency={item.currency} />
                        </span>
                      ))}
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
