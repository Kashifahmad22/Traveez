import { retireRateRequestSchema, type HotelDetail, type HotelRate } from "@ghar/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ReasonDialog } from "@/features/admin/reason-dialog";
import { hotelRatesApi } from "../api/hotel-rates-api";
import { hotelRatesMutationMessage } from "../messages";
import { catalogKeys } from "../query-keys";
import { RateFormDialog, type RateFormMode } from "./rate-form";
import {
  AmountText,
  RATE_STATUS_LABELS,
  RATE_STATUS_TONE,
  ValidityText,
  WeekdayChips,
} from "./rate-display";
import { RateHistoryDialog } from "./rate-history-dialog";
import { groupRates } from "./rate-plan";

type RateDialog =
  | { kind: "form"; mode: RateFormMode }
  | { kind: "retire"; row: HotelRate }
  | { kind: "history"; row: HotelRate };

/**
 * Seasonal net rates of one hotel (SUP-2, sensitive.hotel_rates). Mounted only for holders of that key. Rows are
 * grouped by room category and meal plan; the server computes nothing here: amounts are shown as sent.
 * Rates do not price quotations yet.
 */
export function RatesSection({ hotel, canEdit }: { hotel: HotelDetail; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [showAll, setShowAll] = useState(false);
  const [dialog, setDialog] = useState<RateDialog | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const status = showAll ? "all" : "active";

  const rates = useQuery({
    queryKey: catalogKeys.hotelRates.rates(hotel.id, status),
    queryFn: ({ signal }) => hotelRatesApi.rates.list(hotel.id, { status }, signal),
  });
  const rooms = useQuery({
    queryKey: catalogKeys.hotelRates.rooms(hotel.id, false),
    queryFn: ({ signal }) => hotelRatesApi.rooms.list(hotel.id, false, signal),
  });
  const contracts = useQuery({
    queryKey: catalogKeys.hotelRates.contracts(hotel.id),
    queryFn: ({ signal }) => hotelRatesApi.contracts.list(hotel.id, signal),
  });

  async function refreshAfterWrite(message: string) {
    setDialog(undefined);
    setNotice(message);
    await queryClient.invalidateQueries({ queryKey: catalogKeys.hotelRates.ratesRoot(hotel.id) });
  }

  const groups = rates.isSuccess ? groupRates(rates.data.items) : [];
  const activeRooms = (rooms.data?.items ?? []).filter((room) => !room.archived);
  const activeContracts = (contracts.data?.items ?? []).filter((c) => c.status === "ACTIVE");

  return (
    <section aria-labelledby="rates-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="rates-heading" className="text-lg font-semibold text-foreground">
          Rates
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              checked={showAll}
              onChange={(event) => setShowAll(event.target.checked)}
            />
            Show superseded and retired
          </label>
          {canEdit ? (
            <Button onClick={() => setDialog({ kind: "form", mode: { kind: "add" } })}>
              Add rate
            </Button>
          ) : null}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Net rates per room per night. Weekend and weekday rates sit side by side; a day is priced by
        the one rate that applies to it.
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
          No rates yet. Add the first rate for a room category.
        </p>
      ) : null}

      {groups.map((group) => (
        <div key={group.roomCategoryId} className="space-y-3">
          <h3 className="flex flex-wrap items-center gap-2 text-base font-semibold text-foreground">
            {group.roomName}
            {group.roomArchived ? <Badge tone="danger">Room archived</Badge> : null}
          </h3>
          {group.plans.map((plan) => (
            <div key={plan.mealPlan} className="space-y-2">
              <h4 className="text-sm font-medium text-muted-foreground">{plan.label}</h4>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[56rem] text-left text-sm">
                  <thead className="text-muted-foreground">
                    <tr>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        Season and dates
                      </th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        Days
                      </th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        Single
                      </th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        Double
                      </th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        Extra adult
                      </th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        Child with bed
                      </th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        Child without bed
                      </th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        GST
                      </th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        Contract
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
                    {plan.rows.map((row) => (
                      <tr key={row.id} className="border-t border-border align-top">
                        <th scope="row" className="py-2 pr-3 font-normal text-foreground">
                          <span className="font-medium">{row.seasonName}</span>
                          <p className="text-xs text-muted-foreground">
                            <ValidityText from={row.validFrom} to={row.validTo} />
                          </p>
                        </th>
                        <td className="py-2 pr-3">
                          <WeekdayChips days={row.days} />
                        </td>
                        <td className="py-2 pr-3">
                          <AmountText currency={row.currency} amountMinor={row.singleMinor} />
                        </td>
                        <td className="py-2 pr-3">
                          <AmountText currency={row.currency} amountMinor={row.doubleMinor} />
                        </td>
                        <td className="py-2 pr-3">
                          <AmountText currency={row.currency} amountMinor={row.extraAdultMinor} />
                        </td>
                        <td className="py-2 pr-3">
                          <AmountText currency={row.currency} amountMinor={row.childWithBedMinor} />
                        </td>
                        <td className="py-2 pr-3">
                          <AmountText currency={row.currency} amountMinor={row.childNoBedMinor} />
                        </td>
                        <td className="py-2 pr-3">
                          {row.taxInclusive ? "Included" : "Not included"}
                        </td>
                        <td className="py-2 pr-3">{row.contract?.name ?? "None"}</td>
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
                                  aria-label={`Revise ${row.seasonName}`}
                                  variant="outline"
                                  onClick={() =>
                                    setDialog({ kind: "form", mode: { kind: "revise", row } })
                                  }
                                >
                                  Revise
                                </Button>
                                <Button
                                  aria-label={`Retire ${row.seasonName}`}
                                  variant="outline"
                                  onClick={() => setDialog({ kind: "retire", row })}
                                >
                                  Retire
                                </Button>
                              </>
                            ) : null}
                            <Button
                              aria-label={`History for ${row.seasonName}`}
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
        </div>
      ))}

      {dialog?.kind === "form" ? (
        <RateFormDialog
          hotelId={hotel.id}
          mode={dialog.mode}
          rooms={activeRooms}
          contracts={activeContracts}
          onClose={() => setDialog(undefined)}
          onSaved={(message) => void refreshAfterWrite(message)}
        />
      ) : null}
      {dialog?.kind === "retire" ? (
        <ReasonDialog
          open
          onClose={() => setDialog(undefined)}
          title="Retire rate"
          description={`The ${dialog.row.seasonName} rate for ${dialog.row.roomCategory.name} stops applying. It stays in the history with your reason.`}
          confirmLabel="Retire rate"
          reasonSchema={retireRateRequestSchema.shape.reason}
          destructive
          errorMessage={hotelRatesMutationMessage}
          onConfirm={async (reason) => {
            const { row } = dialog;
            await hotelRatesApi.rates.retire(row.id, row.version, reason);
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
