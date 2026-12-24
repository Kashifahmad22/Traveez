import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { lastMonth, thisMonth, validatePeriod, type Period } from "./period";

export interface PeriodPickerProps {
  /** The period the page is showing (from the URL). */
  period: Period;
  /** Called with a valid period when the user applies it or taps a quick period. */
  onApply: (period: Period) => void;
  /** The API's message for a rejected range (400), shown near the picker. */
  serverError?: string | undefined;
  /** Prefix for the input ids, so two pickers never share an id. Default "performance" (ANL-001). */
  idPrefix?: string;
}

/**
 * From and To calendar dates (IST, inclusive) with quick periods. The draft is checked with the contract's
 * schema; Apply stays disabled while the draft is not a valid range. Quick periods apply at once.
 * Mount with `key` set to the committed period so the draft resets whenever the page's period changes.
 */
export function PeriodPicker({
  period,
  onApply,
  serverError,
  idPrefix = "performance",
}: PeriodPickerProps) {
  const [draft, setDraft] = useState<Period>(period);
  const check = validatePeriod(draft.from, draft.to);
  const errors = check.ok ? {} : check.errors;

  function applyQuick(next: Period) {
    setDraft(next);
    onApply(next);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (check.ok) onApply({ from: draft.from, to: draft.to });
  }

  return (
    <form
      className="space-y-4 rounded-md border border-border bg-surface p-4"
      onSubmit={submit}
      noValidate
      aria-label="Period"
    >
      <fieldset className="grid gap-4 sm:grid-cols-2 sm:max-w-xl">
        <legend className="mb-2 text-sm font-medium text-foreground">Period</legend>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-from`}>From</Label>
          <Input
            id={`${idPrefix}-from`}
            type="date"
            value={draft.from}
            aria-invalid={errors.from ? true : undefined}
            aria-describedby={errors.from ? `${idPrefix}-from-error` : undefined}
            onChange={(event) => setDraft((prev) => ({ ...prev, from: event.target.value }))}
          />
          <FieldError id={`${idPrefix}-from-error`} message={errors.from} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-to`}>To</Label>
          <Input
            id={`${idPrefix}-to`}
            type="date"
            value={draft.to}
            aria-invalid={errors.to ? true : undefined}
            aria-describedby={errors.to ? `${idPrefix}-to-error` : undefined}
            onChange={(event) => setDraft((prev) => ({ ...prev, to: event.target.value }))}
          />
          <FieldError id={`${idPrefix}-to-error`} message={errors.to} />
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => applyQuick(thisMonth())}>
          This month
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => applyQuick(lastMonth())}>
          Last month
        </Button>
        <Button type="submit" disabled={!check.ok}>
          Apply
        </Button>
      </div>
      {serverError ? (
        <p role="alert" className="text-sm text-danger">
          {serverError}
        </p>
      ) : null}
    </form>
  );
}
