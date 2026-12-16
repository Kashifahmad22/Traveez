import {
  vehicleAvailabilityOn,
  vehicleAvailabilityQuerySchema,
  type VehicleAvailabilityPeriod,
  type VehicleAvailabilityStatus,
  type VehicleDetail,
} from "@ghar/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCalendarDate } from "@/lib/format-date";
import { transportRatesApi } from "../api/transport-rates-api";
import { transportRatesMutationMessage } from "../messages";
import { catalogKeys } from "../query-keys";
import { addDays, todayIst } from "../shared/date-window";
import { AvailabilityFormDialog } from "./availability-form";
import { VEHICLE_AVAILABILITY_LABELS } from "./availability-plan";

const STATUS_TONE: Record<VehicleAvailabilityStatus, BadgeTone> = {
  AVAILABLE: "success",
  ON_REQUEST: "warning",
  UNAVAILABLE: "danger",
};

/**
 * Availability periods of one vehicle for a date range (SUP-3). Periods may overlap: the newest one that covers a
 * date decides it (vehicleAvailabilityOn from the contract). Adding and removing need transport.edit.
 */
export function AvailabilitySection({
  vehicle,
  canEdit,
}: {
  vehicle: VehicleDetail;
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const [from, setFrom] = useState(() => todayIst());
  const [to, setTo] = useState(() => addDays(todayIst(), 29));
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; label: string } | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [removeError, setRemoveError] = useState<string | undefined>();
  const range = vehicleAvailabilityQuerySchema.safeParse({ from, to });

  const periods = useQuery({
    queryKey: catalogKeys.vehicleRates.availability(vehicle.id, from, to),
    queryFn: ({ signal }) => transportRatesApi.availability.list(vehicle.id, from, to, signal),
    enabled: range.success,
  });

  async function refresh() {
    await queryClient.invalidateQueries({
      queryKey: catalogKeys.vehicleRates.availabilityRoot(vehicle.id),
    });
  }

  async function remove() {
    if (!removing) return;
    setRemoveError(undefined);
    try {
      await transportRatesApi.availability.remove(removing.id);
      setRemoving(undefined);
      setNotice("Availability period removed.");
      await refresh();
    } catch (error) {
      setRemoveError(transportRatesMutationMessage(error));
    }
  }

  const items: VehicleAvailabilityPeriod[] = periods.data?.items ?? [];
  const statusOnFrom = vehicleAvailabilityOn(items, from);

  return (
    <section aria-labelledby="vehicle-availability-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="vehicle-availability-heading" className="text-lg font-semibold text-foreground">
          Availability
        </h2>
        {canEdit ? <Button onClick={() => setAdding(true)}>Add period</Button> : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 sm:max-w-md">
        <div className="space-y-2">
          <Label htmlFor="vehicle-availability-from">From</Label>
          <Input
            id="vehicle-availability-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="vehicle-availability-to">To</Label>
          <Input
            id="vehicle-availability-to"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
      </div>
      {range.success ? null : (
        <p role="alert" className="text-sm text-danger">
          {range.error.issues[0]?.message ?? "Choose a valid date range."}
        </p>
      )}
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}

      {range.success && periods.isPending ? <LoadingState label="Loading availability" /> : null}
      {periods.isError ? (
        <ApiErrorView error={periods.error} onRetry={() => void periods.refetch()} />
      ) : null}
      {periods.isSuccess && items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No availability periods in this range. Dates without a period are available.
        </p>
      ) : null}
      {periods.isSuccess && items.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="text-muted-foreground">
              <tr>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Dates
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Status
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Note
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Added by
                </th>
                {canEdit ? (
                  <th scope="col" className="py-2 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {items.map((period) => {
                const dates = `${formatCalendarDate(period.dateFrom)} to ${formatCalendarDate(period.dateTo)}`;
                return (
                  <tr key={period.id} className="border-t border-border">
                    <td className="py-2 pr-3">{dates}</td>
                    <td className="py-2 pr-3">
                      <Badge tone={STATUS_TONE[period.status]}>
                        {VEHICLE_AVAILABILITY_LABELS[period.status]}
                      </Badge>
                    </td>
                    <td className="py-2 pr-3">{period.note ?? ""}</td>
                    <td className="py-2 pr-3">{period.createdBy.name}</td>
                    {canEdit ? (
                      <td className="py-2 text-right">
                        <Button
                          aria-label={`Remove period from ${formatCalendarDate(period.dateFrom)}`}
                          variant="outline"
                          onClick={() => {
                            setRemoveError(undefined);
                            setRemoving({ id: period.id, label: dates });
                          }}
                        >
                          Remove
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {periods.isSuccess ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-foreground">
            Status on {formatCalendarDate(from)}
          </h3>
          <p className="flex items-center gap-2 text-sm">
            <Badge tone={STATUS_TONE[statusOnFrom]}>
              {VEHICLE_AVAILABILITY_LABELS[statusOnFrom]}
            </Badge>
            <span className="text-muted-foreground">{vehicle.name}</span>
          </p>
        </div>
      ) : null}

      {adding ? (
        <AvailabilityFormDialog
          vehicleId={vehicle.id}
          defaultFrom={from}
          defaultTo={to}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            setNotice("Availability period added.");
            void refresh();
          }}
        />
      ) : null}

      {removing ? (
        <Dialog
          open
          onClose={() => setRemoving(undefined)}
          title="Remove availability period"
          description={`Remove the period for ${removing.label}?`}
        >
          {removeError ? (
            <p role="alert" className="mb-3 text-sm text-danger">
              {removeError}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setRemoving(undefined)}>
              Cancel
            </Button>
            <Button className="bg-danger hover:bg-red-800" onClick={() => void remove()}>
              Remove period
            </Button>
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}
