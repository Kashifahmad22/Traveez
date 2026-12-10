import type { UseFormRegister } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ScheduleFormValues } from "./schedule-form";

export interface InstalmentRowProps {
  index: number;
  count: number;
  register: UseFormRegister<ScheduleFormValues>;
  errors: {
    label?: string | undefined;
    dueDate?: string | undefined;
    amount?: string | undefined;
  };
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRemove: () => void;
}

/**
 * One instalment row of the edit dialog: label, due date and rupees amount, with move and remove controls.
 * Controls are plain buttons with row-numbered names, so they work from the keyboard and with screen readers.
 */
export function InstalmentRow({
  index,
  count,
  register,
  errors,
  onMoveUp,
  onMoveDown,
  onRemove,
}: InstalmentRowProps) {
  const n = index + 1;
  const id = `instalment-${index}`;
  return (
    <fieldset className="space-y-3 rounded-md border border-border p-3">
      <legend className="px-1 text-sm font-medium text-foreground">Instalment {n}</legend>
      <div className="grid gap-3 sm:grid-cols-[1fr_11rem_9rem]">
        <div className="space-y-2">
          <Label htmlFor={`${id}-label`}>Label</Label>
          <Input
            id={`${id}-label`}
            autoComplete="off"
            aria-invalid={errors.label ? true : undefined}
            aria-describedby={errors.label ? `${id}-label-error` : undefined}
            {...register(`rows.${index}.label`)}
          />
          <FieldError id={`${id}-label-error`} message={errors.label} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-due`}>Due date</Label>
          <Input
            id={`${id}-due`}
            type="date"
            aria-invalid={errors.dueDate ? true : undefined}
            aria-describedby={errors.dueDate ? `${id}-due-error` : undefined}
            {...register(`rows.${index}.dueDate`)}
          />
          <FieldError id={`${id}-due-error`} message={errors.dueDate} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-amount`}>Amount (₹)</Label>
          <Input
            id={`${id}-amount`}
            inputMode="decimal"
            autoComplete="off"
            placeholder="e.g. 20,000.00"
            aria-invalid={errors.amount ? true : undefined}
            aria-describedby={errors.amount ? `${id}-amount-error` : undefined}
            {...register(`rows.${index}.amount`)}
          />
          <FieldError id={`${id}-amount-error`} message={errors.amount} />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={index === 0}
          onClick={onMoveUp}
          aria-label={`Move instalment ${n} up`}
        >
          Move up
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={index >= count - 1}
          onClick={onMoveDown}
          aria-label={`Move instalment ${n} down`}
        >
          Move down
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onRemove}
          aria-label={`Remove instalment ${n}`}
        >
          Remove
        </Button>
      </div>
    </fieldset>
  );
}
