import { useQuery, useQueryClient } from "@tanstack/react-query";
import { idSchema, type VehicleDetail } from "@ghar/contracts";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/format-date";
import { vehiclesApi } from "../api/catalog-api";
import { VEHICLE_TYPE_LABELS, yesNo } from "../labels";
import { catalogKeys } from "../query-keys";
import { DetailItem, DetailSection } from "../shared/detail-parts";
import { LifecycleActions } from "../shared/lifecycle-actions";
import { VEHICLES_PATH } from "./vehicle-list-page";

/**
 * One vehicle. A missing or out-of-scope id answers 404 and shows the same not-found view. Registration
 * and internal notes are operational details; they never reach the selection screen.
 */
export function VehicleDetailPage() {
  const { vehicleId = "" } = useParams();
  const validId = idSchema.safeParse(vehicleId).success;
  const detail = useQuery({
    queryKey: catalogKeys.vehicles.detail(vehicleId),
    queryFn: ({ signal }) => vehiclesApi.get(vehicleId, signal),
    enabled: validId,
  });

  if (!validId) return <NotFoundState />;
  if (detail.isPending) return <LoadingState label="Loading vehicle" />;
  if (detail.isError) {
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }
  return <VehicleView vehicle={detail.data} />;
}

function VehicleView({ vehicle }: { vehicle: VehicleDetail }) {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | undefined>();

  function settle(updated: VehicleDetail, message: string) {
    queryClient.setQueryData(catalogKeys.vehicles.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: catalogKeys.vehicles.lists });
    void queryClient.invalidateQueries({ queryKey: catalogKeys.selection.root });
    setNotice(message);
  }

  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="vehicle-heading">
      <Link to={VEHICLES_PATH} className="text-sm text-accent hover:underline">
        ← Back to vehicles
      </Link>
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="vehicle-heading" className="text-2xl font-semibold text-foreground">
            {vehicle.name}
          </h1>
          <Badge>{VEHICLE_TYPE_LABELS[vehicle.vehicleType]}</Badge>
          {vehicle.archived ? (
            <Badge tone="danger">Archived</Badge>
          ) : (
            <Badge tone="success">Active</Badge>
          )}
        </div>
        <p className="text-sm text-muted-foreground">Owner: {vehicle.owner.name}</p>
      </header>

      <LifecycleActions
        noun="vehicle"
        record={vehicle}
        editHref={`${VEHICLES_PATH}/${vehicle.id}/edit`}
        archive={(id, reason) => vehiclesApi.archive(id, reason)}
        restore={(id, reason) => vehiclesApi.restore(id, reason)}
        onChanged={settle}
        onRuleError={() =>
          void queryClient.invalidateQueries({ queryKey: catalogKeys.vehicles.detail(vehicle.id) })
        }
      />
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <DetailSection title="Vehicle">
          <DetailItem label="Vendor" value={vehicle.supplier.name} />
          <DetailItem
            label="Vendor status"
            value={vehicle.supplier.archived ? "Archived" : "Active"}
          />
          <DetailItem label="Type" value={VEHICLE_TYPE_LABELS[vehicle.vehicleType]} />
          <DetailItem label="Seats" value={String(vehicle.seats)} />
          <DetailItem
            label="Luggage capacity"
            value={vehicle.luggageCapacity === null ? null : String(vehicle.luggageCapacity)}
          />
          <DetailItem label="Air conditioned" value={yesNo(vehicle.airConditioned)} />
          <DetailItem label="Description" value={vehicle.description} wide />
        </DetailSection>

        <DetailSection title="Operation">
          <DetailItem label="Base city" value={vehicle.baseCity} />
          <DetailItem
            label="Operating cities"
            value={vehicle.operatingCities.length > 0 ? vehicle.operatingCities.join(", ") : null}
          />
          <DetailItem label="Owner" value={vehicle.owner.name} />
          <DetailItem label="Created" value={formatDate(vehicle.createdAt)} />
          <DetailItem label="Last updated" value={formatDate(vehicle.updatedAt)} />
        </DetailSection>

        <DetailSection title="Operational details" note="For the team only." wide>
          <DetailItem label="Registration number" value={vehicle.registrationNumber} />
          <DetailItem label="Internal notes" value={vehicle.internalNotes} wide />
        </DetailSection>
      </div>
    </section>
  );
}
