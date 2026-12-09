import { useQuery } from "@tanstack/react-query";
import type { HotelSelection, VehicleSelection } from "@ghar/contracts";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { selectionApi } from "../api/catalog-api";
import { HOTEL_CATEGORY_LABELS, MEAL_PLAN_LABELS, VEHICLE_TYPE_LABELS, yesNo } from "../labels";
import { catalogKeys } from "../query-keys";
import { DetailItem, DetailSection } from "../shared/detail-parts";
import type { SelectedItem, SelectionKind } from "./selection-state";

export interface SelectionDetailDialogProps {
  kind: SelectionKind;
  id: string;
  selected: boolean;
  onClose: () => void;
  onSelect: (item: SelectedItem) => void;
  onRemove: (kind: SelectionKind, id: string) => void;
}

/**
 * Details of one hotel or vehicle from the selection projection. The fetch runs only while the dialog is
 * open. A record that was archived in the meantime answers 404 and shows the standard not-found view.
 */
export function SelectionDetailDialog(props: SelectionDetailDialogProps) {
  const { kind, onClose } = props;
  return (
    <Dialog
      open
      onClose={onClose}
      title={kind === "hotel" ? "Hotel details" : "Vehicle details"}
      description="Only what the itinerary needs. Pick it to add it to the selection."
      size="lg"
    >
      {kind === "hotel" ? <HotelDetailBody {...props} /> : <VehicleDetailBody {...props} />}
    </Dialog>
  );
}

function SelectAction({
  selected,
  item,
  onSelect,
  onRemove,
}: {
  selected: boolean;
  item: SelectedItem;
  onSelect: (item: SelectedItem) => void;
  onRemove: (kind: SelectionKind, id: string) => void;
}) {
  return selected ? (
    <Button variant="outline" onClick={() => onRemove(item.kind, item.id)}>
      Remove from selection
    </Button>
  ) : (
    <Button onClick={() => onSelect(item)}>Select for itinerary</Button>
  );
}

function HotelDetailBody({ id, selected, onSelect, onRemove }: SelectionDetailDialogProps) {
  const detail = useQuery({
    queryKey: catalogKeys.selection.hotel(id),
    queryFn: ({ signal }) => selectionApi.hotels.get(id, signal),
  });
  if (detail.isPending) return <LoadingState label="Loading hotel" />;
  if (detail.isError) {
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }
  const hotel: HotelSelection = detail.data;
  const item: SelectedItem = { kind: "hotel", id: hotel.id, name: hotel.name, place: hotel.city };
  return (
    <div className="space-y-4">
      <DetailSection title={hotel.name} wide>
        <DetailItem
          label="Category"
          value={hotel.starCategory ? HOTEL_CATEGORY_LABELS[hotel.starCategory] : null}
        />
        <DetailItem label="Address" value={hotel.addressLine} wide />
        <DetailItem label="City" value={hotel.city} />
        <DetailItem label="State code" value={hotel.stateCode} />
        <DetailItem label="Country" value={hotel.country} />
        <DetailItem label="Check-in" value={hotel.checkInTime} />
        <DetailItem label="Check-out" value={hotel.checkOutTime} />
        <DetailItem label="Description" value={hotel.description} wide />
        <DetailItem
          label="Amenities"
          value={hotel.amenities.length > 0 ? hotel.amenities.join(", ") : null}
          wide
        />
        <DetailItem
          label="Meal plans"
          value={
            hotel.mealPlans.length > 0
              ? hotel.mealPlans.map((plan) => MEAL_PLAN_LABELS[plan]).join(", ")
              : null
          }
          wide
        />
      </DetailSection>
      <SelectAction selected={selected} item={item} onSelect={onSelect} onRemove={onRemove} />
    </div>
  );
}

function VehicleDetailBody({ id, selected, onSelect, onRemove }: SelectionDetailDialogProps) {
  const detail = useQuery({
    queryKey: catalogKeys.selection.vehicle(id),
    queryFn: ({ signal }) => selectionApi.vehicles.get(id, signal),
  });
  if (detail.isPending) return <LoadingState label="Loading vehicle" />;
  if (detail.isError) {
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }
  const vehicle: VehicleSelection = detail.data;
  const item: SelectedItem = {
    kind: "vehicle",
    id: vehicle.id,
    name: vehicle.name,
    place: vehicle.baseCity,
  };
  return (
    <div className="space-y-4">
      <DetailSection title={vehicle.name} wide>
        <DetailItem label="Type" value={VEHICLE_TYPE_LABELS[vehicle.vehicleType]} />
        <DetailItem label="Seats" value={String(vehicle.seats)} />
        <DetailItem
          label="Luggage capacity"
          value={vehicle.luggageCapacity === null ? null : String(vehicle.luggageCapacity)}
        />
        <DetailItem label="Air conditioned" value={yesNo(vehicle.airConditioned)} />
        <DetailItem label="Base city" value={vehicle.baseCity} />
        <DetailItem
          label="Operating cities"
          value={vehicle.operatingCities.length > 0 ? vehicle.operatingCities.join(", ") : null}
        />
        <DetailItem label="Description" value={vehicle.description} wide />
      </DetailSection>
      <SelectAction selected={selected} item={item} onSelect={onSelect} onRemove={onRemove} />
    </div>
  );
}
