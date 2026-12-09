import { MEAL_PLANS } from "@ghar/contracts";
import { useId } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { MEAL_PLAN_LABELS, type MealPlanValue } from "@/features/catalog/labels";
import { ITEM_KIND_LABELS, NO_LONGER_AVAILABLE } from "../labels";
import type { ItemDraft } from "./day-draft";

export interface ItemRowProps {
  item: ItemDraft;
  /** 1-based position used in the accessible names of the move buttons. */
  dayNumber: number;
  itemNumber: number;
  isFirst: boolean;
  isLast: boolean;
  error: string | undefined;
  readOnly: boolean;
  onChange: (next: ItemDraft) => void;
  onMove: (step: -1 | 1) => void;
  onRemove: () => void;
}

/** One line of a day: a hotel stay, vehicle, activity or note. Items the server marks unavailable say so. */
export function ItemRow(props: ItemRowProps) {
  const { item, dayNumber, itemNumber, error, readOnly } = props;
  const errorId = useId();
  const where = `item ${itemNumber} of day ${dayNumber}`;
  return (
    <li className="space-y-3 rounded-md border border-border bg-background p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Badge tone="info">{ITEM_KIND_LABELS[item.kind]}</Badge>
          {item.kind === "HOTEL_STAY" || item.kind === "VEHICLE" ? (
            <span className="truncate text-sm font-medium text-foreground">{item.label}</span>
          ) : null}
          {(item.kind === "HOTEL_STAY" || item.kind === "VEHICLE") && !item.available ? (
            <Badge tone="warning">{NO_LONGER_AVAILABLE}</Badge>
          ) : null}
        </div>
        {readOnly ? null : (
          <div className="flex flex-wrap gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Move ${where} up`}
              disabled={props.isFirst}
              onClick={() => props.onMove(-1)}
            >
              Up
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Move ${where} down`}
              disabled={props.isLast}
              onClick={() => props.onMove(1)}
            >
              Down
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Remove ${where}`}
              onClick={props.onRemove}
            >
              Remove
            </Button>
          </div>
        )}
      </div>
      <ItemFields
        item={item}
        itemNumber={itemNumber}
        readOnly={readOnly}
        onChange={props.onChange}
        errorId={errorId}
        error={error}
      />
    </li>
  );
}

interface FieldsProps {
  item: ItemDraft;
  itemNumber: number;
  readOnly: boolean;
  onChange: (next: ItemDraft) => void;
  errorId: string;
  error: string | undefined;
}

function ItemFields({ item, itemNumber, readOnly, onChange, errorId, error }: FieldsProps) {
  const base = `${item.key}-${itemNumber}`;
  const ids = {
    nights: useId(),
    rooms: useId(),
    meal: useId(),
    room: useId(),
    text: useId(),
    desc: useId(),
  };
  const errorBlock = <FieldError id={errorId} message={error} />;
  switch (item.kind) {
    case "HOTEL_STAY":
      return (
        <div className="space-y-2">
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor={ids.nights}>Nights</Label>
              <Input
                id={ids.nights}
                inputMode="numeric"
                value={item.nights}
                disabled={readOnly}
                onChange={(e) => onChange({ ...item, nights: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.rooms}>Rooms</Label>
              <Input
                id={ids.rooms}
                inputMode="numeric"
                value={item.rooms}
                disabled={readOnly}
                onChange={(e) => onChange({ ...item, rooms: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.meal}>Meal plan</Label>
              <Select
                id={ids.meal}
                value={item.mealPlan}
                disabled={readOnly}
                onChange={(e) =>
                  onChange({ ...item, mealPlan: e.target.value as "" | MealPlanValue })
                }
              >
                <option value="">Not set</option>
                {MEAL_PLANS.map((plan) => (
                  <option key={plan} value={plan}>
                    {MEAL_PLAN_LABELS[plan]}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.room}>Room</Label>
              <Input
                id={ids.room}
                value={item.roomDescription}
                maxLength={200}
                disabled={readOnly}
                onChange={(e) => onChange({ ...item, roomDescription: e.target.value })}
              />
            </div>
          </div>
          {errorBlock}
        </div>
      );
    case "VEHICLE":
      return (
        <div className="space-y-2">
          <div className="space-y-1.5">
            <Label htmlFor={ids.text}>Vehicle note</Label>
            <Input
              id={ids.text}
              value={item.description}
              maxLength={500}
              disabled={readOnly}
              onChange={(e) => onChange({ ...item, description: e.target.value })}
            />
          </div>
          {errorBlock}
        </div>
      );
    case "ACTIVITY":
      return (
        <div className="space-y-2">
          <div className="space-y-1.5">
            <Label htmlFor={ids.text}>Activity</Label>
            <Input
              id={ids.text}
              value={item.title}
              maxLength={200}
              disabled={readOnly}
              onChange={(e) => onChange({ ...item, title: e.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.desc}>Activity details</Label>
            <Textarea
              id={ids.desc}
              value={item.description}
              maxLength={4000}
              disabled={readOnly}
              onChange={(e) => onChange({ ...item, description: e.target.value })}
            />
          </div>
          {errorBlock}
        </div>
      );
    case "NOTE":
      return (
        <div className="space-y-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${base}-note`}>Note</Label>
            <Textarea
              id={`${base}-note`}
              value={item.description}
              maxLength={4000}
              disabled={readOnly}
              onChange={(e) => onChange({ ...item, description: e.target.value })}
            />
          </div>
          {errorBlock}
        </div>
      );
  }
}
