import { cancelContractRequestSchema, type HotelContract, type HotelDetail } from "@ghar/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ReasonDialog } from "@/features/admin/reason-dialog";
import { formatCalendarDate } from "@/lib/format-date";
import { hotelRatesApi } from "../api/hotel-rates-api";
import { hotelRatesMutationMessage } from "../messages";
import { catalogKeys } from "../query-keys";
import { addDays, todayIst } from "../shared/date-window";
import { ContractFormDialog } from "./contract-form";

type ContractDialog =
  | { kind: "add" }
  | { kind: "edit"; contract: HotelContract }
  | { kind: "cancel"; contract: HotelContract };

/**
 * Supplier contracts of one hotel (SUP-2, sensitive.hotel_rates). Mounted only for holders of that key, so no
 * contract request is made otherwise. A cancelled contract takes no rates; one with active rates cannot be cancelled.
 */
export function ContractsSection({ hotel, canEdit }: { hotel: HotelDetail; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<ContractDialog | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const contracts = useQuery({
    queryKey: catalogKeys.hotelRates.contracts(hotel.id),
    queryFn: ({ signal }) => hotelRatesApi.contracts.list(hotel.id, signal),
  });

  async function refreshAfterWrite(message: string) {
    setDialog(undefined);
    setNotice(message);
    await queryClient.invalidateQueries({ queryKey: catalogKeys.hotelRates.contracts(hotel.id) });
    await queryClient.invalidateQueries({ queryKey: catalogKeys.hotelRates.ratesRoot(hotel.id) });
  }

  return (
    <section aria-labelledby="contracts-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="contracts-heading" className="text-lg font-semibold text-foreground">
          Contracts
        </h2>
        {canEdit ? <Button onClick={() => setDialog({ kind: "add" })}>Add contract</Button> : null}
      </div>
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}

      {contracts.isPending ? <LoadingState label="Loading contracts" /> : null}
      {contracts.isError ? (
        <ApiErrorView error={contracts.error} onRetry={() => void contracts.refetch()} />
      ) : null}
      {contracts.isSuccess && contracts.data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No contracts yet.</p>
      ) : null}
      {contracts.isSuccess && contracts.data.items.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="text-muted-foreground">
              <tr>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Contract
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Valid
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Status
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Active rates
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Created by
                </th>
                {canEdit ? (
                  <th scope="col" className="py-2 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {contracts.data.items.map((contract) => {
                const cancelled = contract.status === "CANCELLED";
                return (
                  <tr key={contract.id} className="border-t border-border align-top">
                    <th scope="row" className="py-2 pr-3 font-medium text-foreground">
                      {contract.name}
                      {contract.reference ? (
                        <p className="text-xs font-normal text-muted-foreground">
                          Ref. {contract.reference}
                        </p>
                      ) : null}
                      {cancelled && contract.cancelReason ? (
                        <p className="text-xs font-normal text-muted-foreground">
                          Cancelled: {contract.cancelReason}
                        </p>
                      ) : null}
                    </th>
                    <td className="py-2 pr-3">
                      {formatCalendarDate(contract.validFrom)} to{" "}
                      {formatCalendarDate(contract.validTo)}
                    </td>
                    <td className="py-2 pr-3">
                      {cancelled ? (
                        <Badge tone="danger">Cancelled</Badge>
                      ) : (
                        <Badge tone="success">Active</Badge>
                      )}
                    </td>
                    <td className="py-2 pr-3">{contract.activeRateCount}</td>
                    <td className="py-2 pr-3">{contract.createdBy.name}</td>
                    {canEdit ? (
                      <td className="py-2 text-right">
                        {cancelled ? null : (
                          <div className="flex justify-end gap-2">
                            <Button
                              aria-label={`Edit ${contract.name}`}
                              variant="outline"
                              onClick={() => setDialog({ kind: "edit", contract })}
                            >
                              Edit
                            </Button>
                            <Button
                              aria-label={`Cancel contract ${contract.name}`}
                              variant="outline"
                              onClick={() => setDialog({ kind: "cancel", contract })}
                            >
                              Cancel contract
                            </Button>
                          </div>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {dialog?.kind === "add" || dialog?.kind === "edit" ? (
        <ContractFormDialog
          hotelId={hotel.id}
          {...(dialog.kind === "edit" ? { contract: dialog.contract } : {})}
          defaultFrom={todayIst()}
          defaultTo={addDays(todayIst(), 364)}
          onClose={() => setDialog(undefined)}
          onSaved={() =>
            void refreshAfterWrite(dialog.kind === "edit" ? "Contract saved." : "Contract added.")
          }
        />
      ) : null}
      {dialog?.kind === "cancel" ? (
        <ReasonDialog
          open
          onClose={() => setDialog(undefined)}
          title="Cancel contract"
          description={`${dialog.contract.name} will stop taking new rates. Cancelling is refused while it still has active rates.`}
          confirmLabel="Cancel contract"
          reasonSchema={cancelContractRequestSchema.shape.reason}
          destructive
          errorMessage={hotelRatesMutationMessage}
          onConfirm={async (reason) => {
            const { contract } = dialog;
            await hotelRatesApi.contracts.cancel(contract.id, contract.version, reason);
            await refreshAfterWrite(`${contract.name} cancelled.`);
          }}
        />
      ) : null}
    </section>
  );
}
