import { useQuery } from "@tanstack/react-query";
import { idSchema } from "@ghar/contracts";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { vehiclesApi } from "../api/catalog-api";
import { CATALOG_ARCHIVED_MESSAGE } from "../messages";
import { catalogKeys } from "../query-keys";
import { VehicleForm } from "./vehicle-form";
import { VEHICLES_PATH } from "./vehicle-list-page";

/** New vehicle. Only reachable with `transport.create` (the route's gate). */
export function CreateVehiclePage() {
  const navigate = useNavigate();
  return (
    <section className="max-w-3xl space-y-6" aria-labelledby="new-vehicle-heading">
      <Link to={VEHICLES_PATH} className="text-sm text-accent hover:underline">
        ← Back to vehicles
      </Link>
      <h1 id="new-vehicle-heading" className="text-2xl font-semibold text-foreground">
        New vehicle
      </h1>
      <VehicleForm
        onSaved={(saved) => void navigate(`${VEHICLES_PATH}/${saved.id}`)}
        onCancel={() => void navigate(VEHICLES_PATH)}
      />
    </section>
  );
}

/** Edit one vehicle. After a version conflict, "Reload" refetches and remounts the form. */
export function EditVehiclePage() {
  const { vehicleId = "" } = useParams();
  const navigate = useNavigate();
  const validId = idSchema.safeParse(vehicleId).success;
  const [generation, setGeneration] = useState(0);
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
  const vehicle = detail.data;
  const backPath = `${VEHICLES_PATH}/${vehicle.id}`;

  return (
    <section className="max-w-3xl space-y-6" aria-labelledby="edit-vehicle-heading">
      <Link to={backPath} className="text-sm text-accent hover:underline">
        ← Back to vehicle
      </Link>
      <h1 id="edit-vehicle-heading" className="text-2xl font-semibold text-foreground">
        Edit {vehicle.name}
      </h1>
      {vehicle.archived ? (
        <p role="status" className="text-sm text-danger">
          {CATALOG_ARCHIVED_MESSAGE}
        </p>
      ) : (
        <VehicleForm
          key={`${vehicle.id}-${generation}`}
          vehicle={vehicle}
          onSaved={(saved) => void navigate(`${VEHICLES_PATH}/${saved.id}`)}
          onCancel={() => void navigate(backPath)}
          onReload={() => {
            void detail.refetch().then(() => setGeneration((value) => value + 1));
          }}
        />
      )}
    </section>
  );
}
