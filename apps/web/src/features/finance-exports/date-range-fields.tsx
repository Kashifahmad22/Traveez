import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldError } from "@/components/ui/field-error";
import type { DateRangeErrors } from "./date-range";

export interface DateRangeFieldsProps {
  range: { from: string; to: string };
  errors: DateRangeErrors;
  onChange: (field: "from" | "to", value: string) => void;
}

/** "From" and "To" calendar dates (inclusive). Messages sit under the field they belong to. */
export function DateRangeFields({ range, errors, onChange }: DateRangeFieldsProps) {
  return (
    <fieldset className="grid gap-4 sm:grid-cols-2 sm:max-w-xl">
      <legend className="mb-2 text-sm font-medium text-foreground">Date range</legend>
      <div className="space-y-2">
        <Label htmlFor="finance-exports-from">From</Label>
        <Input
          id="finance-exports-from"
          type="date"
          value={range.from}
          aria-invalid={errors.from ? true : undefined}
          aria-describedby={errors.from ? "finance-exports-from-error" : undefined}
          onChange={(event) => onChange("from", event.target.value)}
        />
        <FieldError id="finance-exports-from-error" message={errors.from} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="finance-exports-to">To</Label>
        <Input
          id="finance-exports-to"
          type="date"
          value={range.to}
          aria-invalid={errors.to ? true : undefined}
          aria-describedby={errors.to ? "finance-exports-to-error" : undefined}
          onChange={(event) => onChange("to", event.target.value)}
        />
        <FieldError id="finance-exports-to-error" message={errors.to} />
      </div>
    </fieldset>
  );
}
