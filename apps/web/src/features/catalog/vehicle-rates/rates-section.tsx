import {
  retireTransportRateRequestSchema,
  type TransportRate,
  type VehicleDetail,
} from "@ghar/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ReasonDialog } from "@/features/admin/reason-dialog";
import { transportRatesApi } from "../api/transport-rates-api";
import { transportRatesMutationMessage } from "../messages";
import { catalogKeys } from "../query-keys";
import {
  RATE_STATUS_LABELS,
  RATE_STATUS_TONE,
  ValidityText,
  WeekdayChips,
} from "../rates/rate-display";
import { ChargeText, RateAmount, kmTerms } from "./rate-summary";
import { RateFormDialog, type RateFormMode } from "./rate-form";
import { RateHistoryDialog } from "./rate-history-dialog";
import { groupRatesByBasis } from "./rate-plan";

type RateDialog =
  | { kind: "form"; mode: RateFormMode }
  | { kind: "retire"; row: TransportRate }
  | { kind: "history"; row: TransportRate };

/**
 * Net vendor rates of one vehicle (SUP-3, sensitive.transport_costs). Mounted only for holders of that key. Rows
 * are grouped by basis; the server computes nothing here: amounts are shown as sent. Rates do not price
 * quotations yet.
 */
export function RatesSection({ vehicle, canEdit }: { vehicle: VehicleDetail; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [showHistory, setShowHistory] = useState(false);
  const [dialog, setDialog] = useState<RateDialog | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const status = showHistory ? "all" : "active";

  const rates = useQuery({
    queryKey: catalogKeys.vehicleRates.rates(vehicle.id, status),
    queryFn: ({ signal }) => transportRatesApi.rates.list(vehicle.id, { status }, signal),
  });

  async function refreshAfterWrite(message: string) {
    setDialog(undefined);
    setNotice(message);
    await queryClient.invalidateQueries({
      queryKey: catalogKeys.vehicleRates.ratesRoot(vehicle.id),
    });
  }

  const groups = rates.isSuccess ? groupRatesByBasis(rates.data.items) : [];

  return (
    <section aria-labelledby="transport-rates-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="transport-rates-heading" className="text-lg font-semibold text-foreground">
          Rates
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              checked={showHistory}
              onChange={(event) => setShowHistory(event.target.checked)}
            />
            Show history rows
          </label>
          {canEdit ? (
            <Button onClick={() => setDialog({ kind: "form", mode: { kind: "add" } })}>
              Add rate
            </Button>
          ) : null}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Net vendor rates for this vehicle, one basis per row. A day is priced by the one rate that
        applies to it. Rates do not price quotations yet.
      </p>
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}

      {rates.isPending ? <LoadingState label="Loading rates" /> : null}
      {rates.isError ? (
        <ApiErrorView error={rates.error} onRetry={() => void rates.refetch()} />
      ) : null}
      {rates.isSuccess && groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No rates yet. Add the first rate for this vehicle.
        </p>
      ) : null}

      {groups.map((group) => (
        <div key={group.basis} className="space-y-2">
          <h3 className="text-base font-semibold text-foreground">{group.label}</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[60rem] text-left text-sm">
              <thead className="text-muted-foreground">
                <tr>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Name and dates
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Route
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Days
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Amount
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Km terms
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Charges
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    GST
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Status
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {group.rows.map((row) => (
                  <tr key={row.id} className="border-t border-border align-top">
                    <th scope="row" className="py-2 pr-3 font-normal text-foreground">
                      <span className="font-medium">{row.name}</span>
                      <p className="text-xs text-muted-foreground">
                        <ValidityText from={row.validFrom} to={row.validTo} />
                      </p>
                    </th>
                    <td className="py-2 pr-3">
                      {row.routeFrom !== null && row.routeTo !== null
                        ? `${row.routeFrom} to ${row.routeTo}`
                        : "Not used"}
                    </td>
                    <td className="py-2 pr-3">
                      <WeekdayChips days={row.days} />
                    </td>
                    <td className="py-2 pr-3">
                      <RateAmount row={row} />
                    </td>
                    <td className="py-2 pr-3">{kmTerms(row)}</td>
                    <td className="py-2 pr-3">
                      {row.charges.length === 0 ? (
                        "None"
                      ) : (
                        <ul className="space-y-1">
                          {row.charges.map((charge, index) => (
                            <li key={`${charge.type}-${index}`}>
                              <ChargeText row={charge} currency={row.currency} />
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="py-2 pr-3">{row.taxInclusive ? "Included" : "Not included"}</td>
                    <td className="py-2 pr-3">
                      <Badge tone={RATE_STATUS_TONE[row.status]}>
                        {RATE_STATUS_LABELS[row.status]}
                      </Badge>
                    </td>
                    <td className="py-2 text-right">
                      <div className="flex flex-wrap justify-end gap-2">
                        {canEdit && row.status === "ACTIVE" ? (
                          <>
                            <Button
                              aria-label={`Revise ${row.name}`}
                              variant="outline"
                              onClick={() =>
                                setDialog({ kind: "form", mode: { kind: "revise", row } })
                              }
                            >
                              Revise
                            </Button>
                            <Button
                              aria-label={`Retire ${row.name}`}
                              variant="outline"
                              onClick={() => setDialog({ kind: "retire", row })}
                            >
                              Retire
                            </Button>
                          </>
                        ) : null}
                        <Button
                          aria-label={`History for ${row.name}`}
                          variant="ghost"
                          onClick={() => setDialog({ kind: "history", row })}
                        >
                          History
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      {dialog?.kind === "form" ? (
        <RateFormDialog
          vehicleId={vehicle.id}
          mode={dialog.mode}
          onClose={() => setDialog(undefined)}
          onSaved={(message) => void refreshAfterWrite(message)}
        />
      ) : null}
      {dialog?.kind === "retire" ? (
        <ReasonDialog
          open
          onClose={() => setDialog(undefined)}
          title="Retire rate"
          description={`The ${dialog.row.name} rate stops applying. It stays in the history with your reason.`}
          confirmLabel="Retire rate"
          reasonSchema={retireTransportRateRequestSchema.shape.reason}
          destructive
          errorMessage={transportRatesMutationMessage}
          onConfirm={async (reason) => {
            const { row } = dialog;
            await transportRatesApi.rates.retire(row.id, row.version, reason);
            await refreshAfterWrite("Rate retired.");
          }}
        />
      ) : null}
      {dialog?.kind === "history" ? (
        <RateHistoryDialog row={dialog.row} onClose={() => setDialog(undefined)} />
      ) : null}
    </section>
  );
}
