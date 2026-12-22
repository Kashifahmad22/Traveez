import { useQuery } from "@tanstack/react-query";
import { destinationParentAllowed, type DestinationType } from "@ghar/contracts";
import { useState } from "react";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { destinationsApi } from "@/features/destinations/api/destinations-api";
import { destinationKeys } from "@/features/destinations/query-keys";
import { OptionCombobox } from "@/features/destinations/picker/option-combobox";
import { useDebouncedValue } from "@/features/catalog/shared/list-params";
import type { ParentChoice } from "./destination-form-values";

const PARENT_RESULTS = 20;

export interface DestinationParentPickerProps {
  id: string;
  /** The type of the place being added or edited: only places ranked higher than it are offered. */
  childType: DestinationType;
  /** The place being edited, which can never be its own parent. */
  excludeId?: string | undefined;
  value: ParentChoice | undefined;
  onChange: (parent: ParentChoice) => void;
  error?: string | undefined;
}

/**
 * "Located in": searches the active destinations (GET /destinations?q), keeps only the places that can hold this
 * type, and shows the chosen place's path. Required for every place except a country (the form hides it then).
 */
export function DestinationParentPicker({
  id,
  childType,
  excludeId,
  value,
  onChange,
  error,
}: DestinationParentPickerProps) {
  const [text, setText] = useState("");
  const q = useDebouncedValue(text.trim(), 250);
  const params = { page: 1, pageSize: PARENT_RESULTS, q, includeArchived: false };
  const search = useQuery({
    queryKey: destinationKeys.list(params),
    queryFn: ({ signal }) => destinationsApi.list(params, signal),
    enabled: q !== "",
  });
  const candidates = (search.data?.items ?? []).filter(
    (place) =>
      !place.archived && place.id !== excludeId && destinationParentAllowed(place.type, childType),
  );
  const noMatch = q !== "" && search.isSuccess && candidates.length === 0;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Located in</Label>
      <p id={hintId} className="text-xs text-muted-foreground">
        Search for the place this one sits in. Only places of a higher level are offered.
      </p>
      <OptionCombobox
        id={id}
        listLabel="Places to choose from"
        value={text}
        onValueChange={setText}
        items={candidates.map((place) => ({
          key: place.id,
          label: place.name,
          description: place.path,
        }))}
        onChoose={(item) => {
          const chosen = candidates.find((place) => place.id === item.key);
          if (!chosen) return;
          onChange({
            id: chosen.id,
            name: chosen.name,
            type: chosen.type,
            path: chosen.path,
          });
          setText("");
        }}
        placeholder="Search by name"
        maxLength={80}
        invalid={error !== undefined}
        describedBy={[hintId, error ? errorId : undefined].filter(Boolean).join(" ")}
      />
      {noMatch ? (
        <p className="text-xs text-muted-foreground">
          No active place of a higher level matches. Add or restore the parent place first.
        </p>
      ) : null}
      {value ? (
        <p className="text-sm text-foreground">Selected: {value.path || value.name}</p>
      ) : null}
      <FieldError id={errorId} message={error} />
    </div>
  );
}
