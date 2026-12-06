import { useId } from "react";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { percentTextToBps } from "./access-model";

export const DISCOUNT_ERROR = "Enter 0–100 with up to two decimals";

/** Percent text in, integer basis points out (see percentTextToBps). No floating-point value is ever built. */
export function DiscountField({
  text,
  editable,
  changed,
  onChange,
}: {
  text: string;
  editable: boolean;
  changed: boolean;
  onChange: (text: string) => void;
}) {
  const id = useId();
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const invalid = percentTextToBps(text) === undefined;
  return (
    <div className="max-w-xs space-y-2">
      <Label htmlFor={id}>Maximum discount (%)</Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          value={text}
          disabled={!editable}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={invalid ? `${helpId} ${errorId}` : helpId}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
      <p id={helpId} className="text-xs text-muted-foreground">
        The highest discount this employee can give without approval.
        {changed ? " Changed." : ""}
      </p>
      <FieldError id={errorId} message={invalid ? DISCOUNT_ERROR : undefined} />
    </div>
  );
}
