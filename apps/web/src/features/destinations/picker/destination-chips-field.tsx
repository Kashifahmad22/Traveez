import { useState } from "react";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { addDestinationName } from "./chip-values";
import { OptionCombobox } from "./option-combobox";
import { useDestinationOptions } from "./use-destination-options";

export interface DestinationChipsFieldProps {
  /** Id of the text input; the "Destinations" label points at it. */
  id: string;
  /** The destination names chosen so far. The payload is this list of strings. */
  values: readonly string[];
  onChange: (next: string[]) => void;
  /** The contract's limit for the form (enquiry or itinerary). */
  max: number;
  error?: string | undefined;
}

/**
 * Destinations as removable chips, shared by the enquiry and itinerary forms. Suggestions come from the managed
 * list (the picker fills in the canonical name); typed text is accepted as it is, so a place not on the list
 * still works. The value stays a list of names.
 */
export function DestinationChipsField({
  id,
  values,
  onChange,
  max,
  error,
}: DestinationChipsFieldProps) {
  const [text, setText] = useState("");
  const options = useDestinationOptions(text);
  const full = values.length >= max;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;

  function add(name: string) {
    const next = addDestinationName(values, name, max);
    if (next.length !== values.length) onChange(next);
    setText("");
  }

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Destinations</Label>
      <p id={hintId} className="text-xs text-muted-foreground">
        Add up to {max} places. Pick a suggestion, or type a place that is not on the list yet.
      </p>
      {values.length > 0 ? (
        <ul aria-label="Destinations chosen" className="flex flex-wrap gap-2">
          {values.map((name, index) => (
            <li
              key={`${index}-${name}`}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-3 py-1 text-sm"
            >
              <span>{name}</span>
              <button
                type="button"
                className="ml-1 rounded px-1 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                aria-label={`Remove ${name}`}
                onClick={() => onChange(values.filter((_, i) => i !== index))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <OptionCombobox
        id={id}
        listLabel="Destination suggestions"
        value={text}
        onValueChange={setText}
        items={options.map((option) => ({
          key: option.id,
          label: option.name,
          description: option.path,
        }))}
        onChoose={(item) => add(item.label)}
        onFreeText={add}
        placeholder="For example Goa"
        maxLength={100}
        disabled={full}
        invalid={error !== undefined}
        describedBy={[hintId, error ? errorId : undefined].filter(Boolean).join(" ")}
      />
      <FieldError id={errorId} message={error} />
    </div>
  );
}
