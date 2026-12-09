import { useQuery } from "@tanstack/react-query";
import { idSchema } from "@ghar/contracts";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { hotelsApi } from "../api/catalog-api";
import { CATALOG_ARCHIVED_MESSAGE } from "../messages";
import { catalogKeys } from "../query-keys";
import { HOTELS_PATH } from "./hotel-list-page";
import { HotelForm } from "./hotel-form";

/** New hotel property. Only reachable with `hotels.create` (the route's gate). */
export function CreateHotelPage() {
  const navigate = useNavigate();
  return (
    <section className="max-w-3xl space-y-6" aria-labelledby="new-hotel-heading">
      <Link to={HOTELS_PATH} className="text-sm text-accent hover:underline">
        ← Back to hotel properties
      </Link>
      <h1 id="new-hotel-heading" className="text-2xl font-semibold text-foreground">
        New hotel property
      </h1>
      <HotelForm
        onSaved={(saved) => void navigate(`${HOTELS_PATH}/${saved.id}`)}
        onCancel={() => void navigate(HOTELS_PATH)}
      />
    </section>
  );
}

/**
 * Edit one hotel property. After a version conflict, "Reload" refetches the record and remounts the form
 * with the latest values, so the unsaved edits are replaced on purpose.
 */
export function EditHotelPage() {
  const { hotelId = "" } = useParams();
  const navigate = useNavigate();
  const validId = idSchema.safeParse(hotelId).success;
  const [generation, setGeneration] = useState(0);
  const detail = useQuery({
    queryKey: catalogKeys.hotels.detail(hotelId),
    queryFn: ({ signal }) => hotelsApi.get(hotelId, signal),
    enabled: validId,
  });

  if (!validId) return <NotFoundState />;
  if (detail.isPending) return <LoadingState label="Loading hotel property" />;
  if (detail.isError) {
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }
  const hotel = detail.data;
  const backPath = `${HOTELS_PATH}/${hotel.id}`;

  return (
    <section className="max-w-3xl space-y-6" aria-labelledby="edit-hotel-heading">
      <Link to={backPath} className="text-sm text-accent hover:underline">
        ← Back to hotel property
      </Link>
      <h1 id="edit-hotel-heading" className="text-2xl font-semibold text-foreground">
        Edit {hotel.name}
      </h1>
      {hotel.archived ? (
        <p role="status" className="text-sm text-danger">
          {CATALOG_ARCHIVED_MESSAGE}
        </p>
      ) : (
        <HotelForm
          key={`${hotel.id}-${generation}`}
          hotel={hotel}
          onSaved={(saved) => void navigate(`${HOTELS_PATH}/${saved.id}`)}
          onCancel={() => void navigate(backPath)}
          onReload={() => {
            void detail.refetch().then(() => setGeneration((value) => value + 1));
          }}
        />
      )}
    </section>
  );
}
