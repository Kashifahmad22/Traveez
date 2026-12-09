import { MAX_DAY_ITEMS } from "@ghar/contracts";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { SelectedItem } from "@/features/catalog/selection/selection-state";
import { ItemPickerDialog } from "./item-picker-dialog";
import { ItemRow } from "./item-row";
import {
  moveItemIn,
  newActivity,
  newHotelStay,
  newNote,
  newVehicle,
  addItemTo,
  removeItemFrom,
  replaceItemIn,
  type DayDraft,
  type ItemDraft,
} from "./day-draft";

export interface DayCardProps {
  day: DayDraft;
  /** 0-based position; the day number shown is index + 1. */
  index: number;
  dayCount: number;
  /** Plan errors keyed by position ("2" for the day, "2.1" for its second item). */
  errors: Readonly<Record<string, string>>;
  readOnly: boolean;
  onChange: (next: DayDraft) => void;
  onMove: (step: -1 | 1) => void;
  onRemove: () => void;
}

/** One day of the plan: title, description, overnight city and its items in order. */
export function DayCard({
  day,
  index,
  dayCount,
  errors,
  readOnly,
  onChange,
  onMove,
  onRemove,
}: DayCardProps) {
  const dayNumber = index + 1;
  const [picking, setPicking] = useState<"hotel" | "vehicle" | undefined>();
  const ids = { title: useId(), description: useId(), city: useId(), titleError: useId() };
  const full = day.items.length >= MAX_DAY_ITEMS;

  function addItem(item: ItemDraft) {
    onChange(addItemTo(day, item));
  }

  function onPick(selected: SelectedItem) {
    setPicking(undefined);
    if (selected.kind === "hotel") {
      addItem(newHotelStay({ id: selected.id, label: `${selected.name}, ${selected.place}` }));
    } else {
      addItem(newVehicle({ id: selected.id, label: `${selected.name} (${selected.place})` }));
    }
  }

  return (
    <section
      aria-labelledby={`${ids.title}-heading`}
      className="space-y-4 rounded-md border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${ids.title}-heading`} className="text-base font-semibold text-foreground">
          Day {dayNumber}
        </h3>
        {readOnly ? null : (
          <div className="flex flex-wrap gap-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={`Move day ${dayNumber} up`}
              disabled={index === 0}
              onClick={() => onMove(-1)}
            >
              Move up
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={`Move day ${dayNumber} down`}
              disabled={index === dayCount - 1}
              onClick={() => onMove(1)}
            >
              Move down
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Remove day ${dayNumber}`}
              onClick={onRemove}
            >
              Remove day
            </Button>
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={ids.title}>Day {dayNumber} title</Label>
          <Input
            id={ids.title}
            value={day.title}
            maxLength={200}
            disabled={readOnly}
            aria-invalid={errors[String(index)] ? true : undefined}
            aria-describedby={errors[String(index)] ? ids.titleError : undefined}
            onChange={(e) => onChange({ ...day, title: e.target.value })}
          />
          <FieldError id={ids.titleError} message={errors[String(index)]} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={ids.city}>Overnight city</Label>
          <Input
            id={ids.city}
            value={day.overnightCity}
            maxLength={100}
            disabled={readOnly}
            onChange={(e) => onChange({ ...day, overnightCity: e.target.value })}
          />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor={ids.description}>Day description</Label>
          <Textarea
            id={ids.description}
            value={day.description}
            maxLength={4000}
            disabled={readOnly}
            onChange={(e) => onChange({ ...day, description: e.target.value })}
          />
        </div>
      </div>

      {day.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No items on this day yet.</p>
      ) : (
        <ol className="space-y-3" aria-label={`Items on day ${dayNumber}`}>
          {day.items.map((item, itemIndex) => (
            <ItemRow
              key={item.key}
              item={item}
              dayNumber={dayNumber}
              itemNumber={itemIndex + 1}
              isFirst={itemIndex === 0}
              isLast={itemIndex === day.items.length - 1}
              error={errors[`${index}.${itemIndex}`]}
              readOnly={readOnly}
              onChange={(next) => onChange(replaceItemIn(day, itemIndex, next))}
              onMove={(step) => onChange(moveItemIn(day, itemIndex, step))}
              onRemove={() => onChange(removeItemFrom(day, itemIndex))}
            />
          ))}
        </ol>
      )}

      {readOnly ? null : (
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label={`Add items to day ${dayNumber}`}
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={full}
            onClick={() => setPicking("hotel")}
          >
            Add hotel stay
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={full}
            onClick={() => setPicking("vehicle")}
          >
            Add vehicle
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={full}
            onClick={() => addItem(newActivity())}
          >
            Add activity
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={full}
            onClick={() => addItem(newNote())}
          >
            Add note
          </Button>
          {full ? (
            <p className="w-full text-sm text-muted-foreground">
              A day can hold up to {MAX_DAY_ITEMS} items.
            </p>
          ) : null}
        </div>
      )}

      {picking ? (
        <ItemPickerDialog kind={picking} onPick={onPick} onClose={() => setPicking(undefined)} />
      ) : null}
    </section>
  );
}
