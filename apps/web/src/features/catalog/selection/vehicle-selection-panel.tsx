import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { VEHICLE_TYPES, vehicleSelectionQuerySchema, type VehicleSelection } from "@ghar/contracts";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { CATALOG_PAGE_SIZE, selectionApi } from "../api/catalog-api";
import { VEHICLE_TYPE_LABELS } from "../labels";
import { catalogKeys } from "../query-keys";
import { useDebouncedValue } from "../shared/list-params";
import { SelectionResults } from "./selection-results";
import type { SelectionPanelProps } from "./selection-panel-types";

const SEAT_OPTIONS = [4, 7, 12, 20, 40] as const;

function vehicleCard(vehicle: VehicleSelection) {
  return {
    id: vehicle.id,
    name: vehicle.name,
    place: vehicle.baseCity,
    meta: `${VEHICLE_TYPE_LABELS[vehicle.vehicleType]} · ${vehicle.seats} seats${
      vehicle.airConditioned ? " · AC" : ""
    }`,
  };
}

/**
 * Vehicles available for an itinerary: the selection projection only (no vendor, no registration, no
 * costs). Filters are local to the panel and sent as the contract's selection query.
 */
export function VehicleSelectionPanel({
  selection,
  onDetails,
  onSelect,
  onRemove,
}: SelectionPanelProps) {
  const [text, setText] = useState("");
  const [city, setCity] = useState("");
  const [type, setType] = useState("");
  const [seats, setSeats] = useState("");
  const [page, setPage] = useState(1);
  const debouncedText = useDebouncedValue(text.trim());
  const debouncedCity = useDebouncedValue(city.trim());
  const vehicleType = VEHICLE_TYPES.find((item) => item === type);
  const minSeats = SEAT_OPTIONS.find((item) => String(item) === seats);
  const query = vehicleSelectionQuerySchema.parse({
    page,
    pageSize: CATALOG_PAGE_SIZE,
    ...(debouncedText ? { q: debouncedText } : {}),
    ...(debouncedCity ? { city: debouncedCity } : {}),
    ...(vehicleType ? { vehicleType } : {}),
    ...(minSeats ? { minSeats } : {}),
  });
  const list = useQuery({
    queryKey: catalogKeys.selection.vehicles(query),
    queryFn: ({ signal }) => selectionApi.vehicles.list(query, signal),
    placeholderData: keepPreviousData,
  });
  const selectedIds = new Set(
    selection.filter((item) => item.kind === "vehicle").map((item) => item.id),
  );

  return (
    <div className="space-y-4">
      <form
        role="search"
        aria-label="Filter vehicles"
        onSubmit={(event) => event.preventDefault()}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="space-y-2 lg:col-span-2">
          <Label htmlFor="selection-vehicle-search">Search</Label>
          <Input
            id="selection-vehicle-search"
            type="search"
            autoComplete="off"
            placeholder="Vehicle name"
            maxLength={100}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setPage(1);
            }}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="selection-vehicle-city">Base city</Label>
          <Input
            id="selection-vehicle-city"
            type="text"
            autoComplete="off"
            maxLength={100}
            value={city}
            onChange={(event) => {
              setCity(event.target.value);
              setPage(1);
            }}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="selection-vehicle-type">Vehicle type</Label>
          <Select
            id="selection-vehicle-type"
            value={type}
            onChange={(event) => {
              setType(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All types</option>
            {VEHICLE_TYPES.map((item) => (
              <option key={item} value={item}>
                {VEHICLE_TYPE_LABELS[item]}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="selection-vehicle-seats">Seats</Label>
          <Select
            id="selection-vehicle-seats"
            value={seats}
            onChange={(event) => {
              setSeats(event.target.value);
              setPage(1);
            }}
          >
            <option value="">Any number of seats</option>
            {SEAT_OPTIONS.map((item) => (
              <option key={item} value={item}>
                At least {item} seats
              </option>
            ))}
          </Select>
        </div>
      </form>
      <SelectionResults<VehicleSelection>
        kind="vehicle"
        list={list}
        toCard={vehicleCard}
        pageSize={query.pageSize}
        filtersActive={
          debouncedText !== "" ||
          debouncedCity !== "" ||
          vehicleType !== undefined ||
          minSeats !== undefined
        }
        emptyCopy="No vehicles are available to pick yet."
        selectedIds={selectedIds}
        onPage={setPage}
        onDetails={(id) => onDetails("vehicle", id)}
        onSelect={(card) =>
          onSelect({ kind: "vehicle", id: card.id, name: card.name, place: card.place })
        }
        onRemove={onRemove}
      />
    </div>
  );
}
