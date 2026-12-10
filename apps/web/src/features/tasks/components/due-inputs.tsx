import type { UseFormRegisterReturn } from "react-hook-form";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useId } from "react";

/**
 * Due date and time in IST, typed as a calendar date and a 24-hour time. The caller converts them with
 * istToInstant before anything is sent; the browser's own zone is never used.
 */
export function DueInputs({
  date,
  time,
  dateError,
  timeError,
}: {
  date: UseFormRegisterReturn;
  time: UseFormRegisterReturn;
  dateError?: string | undefined;
  timeError?: string | undefined;
}) {
  const base = useId();
  const dateId = `${base}-due-date`;
  const timeId = `${base}-due-time`;
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-foreground">Due (IST)</legend>
      <p className="text-xs text-muted-foreground">
        Leave the date empty for no due date. The time defaults to 10:00 when a date is set.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={dateId}>Due date</Label>
          <Input
            id={dateId}
            type="date"
            aria-invalid={dateError ? true : undefined}
            aria-describedby={dateError ? `${dateId}-error` : undefined}
            {...date}
          />
          <FieldError id={`${dateId}-error`} message={dateError} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={timeId}>Due time</Label>
          <Input
            id={timeId}
            type="time"
            aria-invalid={timeError ? true : undefined}
            aria-describedby={timeError ? `${timeId}-error` : undefined}
            {...time}
          />
          <FieldError id={`${timeId}-error`} message={timeError} />
        </div>
      </div>
    </fieldset>
  );
}
