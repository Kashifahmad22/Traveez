import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ItineraryTemplateSummary } from "@ghar/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useDebouncedValue } from "@/features/catalog/shared/list-params";
import { OptionCombobox, type ComboboxItem } from "@/features/destinations/picker/option-combobox";
import { itineraryTemplatesApi } from "../api/templates-api";
import { templateKeys } from "../query-keys";

const PICKER_LIMIT = 10;
const SEARCH_DEBOUNCE_MS = 250;

export interface TemplatePickerProps {
  id: string;
  selected: ItineraryTemplateSummary | undefined;
  onChoose: (template: ItineraryTemplateSummary) => void;
  onClear: () => void;
  /** Shown under the chosen template, e.g. when its nights differ from the enquiry dates. */
  note?: string | undefined;
}

/**
 * "Start from template" combobox for the new option dialog. Lists active templates only (GET /itinerary-templates
 * with q). The dialog decides what a choice changes; this picker only shows the choice.
 */
export function TemplatePicker({ id, selected, note, onChoose, onClear }: TemplatePickerProps) {
  const [text, setText] = useState("");
  const q = useDebouncedValue(text.trim(), SEARCH_DEBOUNCE_MS);
  const params = {
    page: 1,
    pageSize: PICKER_LIMIT,
    q: q === "" ? undefined : q,
    includeArchived: false,
  };
  const list = useQuery({
    queryKey: templateKeys.list(params),
    queryFn: ({ signal }) => itineraryTemplatesApi.list(params, signal),
    placeholderData: keepPreviousData,
  });
  const templates = list.data?.items ?? [];
  const items: ComboboxItem[] = templates.map((template) => ({
    key: template.id,
    label: template.name,
    description: `${template.dayCount} ${template.dayCount === 1 ? "day" : "days"}${
      template.destinations.length > 0 ? ` · ${template.destinations.join(", ")}` : ""
    }`,
  }));

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Start from template</Label>
      <OptionCombobox
        id={id}
        listLabel="Templates"
        value={text}
        onValueChange={setText}
        items={items}
        placeholder="Search templates"
        maxLength={100}
        onChoose={(item) => {
          const template = templates.find((entry) => entry.id === item.key);
          if (!template) return;
          setText(template.name);
          onChoose(template);
        }}
      />
      <p className="text-xs text-muted-foreground">
        Optional. The days are copied into the new option.
      </p>
      {list.isError ? (
        <p role="alert" className="text-sm text-danger">
          Templates could not be loaded.
        </p>
      ) : null}
      {selected ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-foreground">
          <span>
            Starting from <strong>{selected.name}</strong> · {selected.dayCount}{" "}
            {selected.dayCount === 1 ? "day" : "days"}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setText("");
              onClear();
            }}
          >
            Remove template
          </Button>
        </div>
      ) : null}
      {note ? (
        <p role="note" className="text-sm text-muted-foreground">
          {note}
        </p>
      ) : null}
    </div>
  );
}
