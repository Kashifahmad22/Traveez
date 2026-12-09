import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { HOTEL_CATEGORIES, hotelSelectionQuerySchema, type HotelSelection } from "@ghar/contracts";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { CATALOG_PAGE_SIZE, selectionApi } from "../api/catalog-api";
import { HOTEL_CATEGORY_LABELS } from "../labels";
import { catalogKeys } from "../query-keys";
import { useDebouncedValue } from "../shared/list-params";
import { SelectionResults } from "./selection-results";
import type { SelectionPanelProps } from "./selection-panel-types";

function hotelCard(hotel: HotelSelection) {
  const meta = [
    hotel.starCategory ? HOTEL_CATEGORY_LABELS[hotel.starCategory] : null,
    hotel.stateCode ? `State ${hotel.stateCode}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    id: hotel.id,
    name: hotel.name,
    place: hotel.city,
    meta: meta || "Category not set",
  };
}

/**
 * Hotels available for an itinerary: the selection projection only (no supplier, no contacts, no costs).
 * Filters are local to the panel and sent as the contract's selection query.
 */
export function HotelSelectionPanel({
  selection,
  onDetails,
  onSelect,
  onRemove,
}: SelectionPanelProps) {
  const [text, setText] = useState("");
  const [city, setCity] = useState("");
  const [star, setStar] = useState("");
  const [page, setPage] = useState(1);
  const debouncedText = useDebouncedValue(text.trim());
  const debouncedCity = useDebouncedValue(city.trim());
  const starCategory = HOTEL_CATEGORIES.find((item) => item === star);
  const query = hotelSelectionQuerySchema.parse({
    page,
    pageSize: CATALOG_PAGE_SIZE,
    ...(debouncedText ? { q: debouncedText } : {}),
    ...(debouncedCity ? { city: debouncedCity } : {}),
    ...(starCategory ? { starCategory } : {}),
  });
  const list = useQuery({
    queryKey: catalogKeys.selection.hotels(query),
    queryFn: ({ signal }) => selectionApi.hotels.list(query, signal),
    placeholderData: keepPreviousData,
  });
  const selectedIds = new Set(
    selection.filter((item) => item.kind === "hotel").map((item) => item.id),
  );

  return (
    <div className="space-y-4">
      <form
        role="search"
        aria-label="Filter hotels"
        onSubmit={(event) => event.preventDefault()}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="space-y-2 lg:col-span-2">
          <Label htmlFor="selection-hotel-search">Search</Label>
          <Input
            id="selection-hotel-search"
            type="search"
            autoComplete="off"
            placeholder="Hotel name"
            maxLength={100}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setPage(1);
            }}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="selection-hotel-city">City</Label>
          <Input
            id="selection-hotel-city"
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
          <Label htmlFor="selection-hotel-category">Category</Label>
          <Select
            id="selection-hotel-category"
            value={star}
            onChange={(event) => {
              setStar(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All categories</option>
            {HOTEL_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {HOTEL_CATEGORY_LABELS[category]}
              </option>
            ))}
          </Select>
        </div>
      </form>
      <SelectionResults<HotelSelection>
        kind="hotel"
        list={list}
        toCard={hotelCard}
        pageSize={query.pageSize}
        filtersActive={debouncedText !== "" || debouncedCity !== "" || starCategory !== undefined}
        emptyCopy="No hotels are available to pick yet."
        selectedIds={selectedIds}
        onPage={setPage}
        onDetails={(id) => onDetails("hotel", id)}
        onSelect={(card) =>
          onSelect({ kind: "hotel", id: card.id, name: card.name, place: card.place })
        }
        onRemove={onRemove}
      />
    </div>
  );
}
