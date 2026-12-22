import {
  MAX_CHARGES_PER_RATE,
  TRANSPORT_CHARGE_BASES,
  TRANSPORT_CHARGE_TYPES,
} from "@ghar/contracts";
import type { CurrencyCode } from "@ghar/contracts";
import { useFieldArray, useWatch, type UseFormReturn } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Field, controlProps } from "../shared/form-field";
import {
  CHARGE_BASIS_LABELS,
  CHARGE_TYPE_LABELS,
  emptyChargeValues,
  firstUnusedChargeType,
  type RateErrors,
  type RateFormValues,
} from "./rate-plan";

/**
 * Extra charges of one rate (SUP-3). Up to 10 rows; each type once (the contract refuses duplicates, and the
 * form shows that on the list). An amount is not asked for at actuals, and a name only for "Other".
 */
export function ChargeRows({
  form,
  currency,
  errors,
}: {
  form: UseFormReturn<RateFormValues>;
  currency: CurrencyCode;
  errors: RateErrors;
}) {
  const { control, register } = form;
  const { fields, append, remove } = useFieldArray({ control, name: "charges" });
  const charges = useWatch({ control, name: "charges" });
  const full = fields.length >= MAX_CHARGES_PER_RATE;

  return (
    <fieldset
      className="space-y-3"
      aria-describedby="charges-hint"
      aria-invalid={errors.charges ? true : undefined}
    >
      <legend className="text-sm font-medium text-foreground">Extra charges</legend>
      <p id="charges-hint" className="text-sm text-muted-foreground">
        Up to {MAX_CHARGES_PER_RATE} charges, each type once. Driver allowance, night charge, toll,
        parking, state permit or other.
      </p>
      {errors.charges ? (
        <p role="alert" className="text-sm text-danger">
          {errors.charges}
        </p>
      ) : null}

      {fields.map((field, index) => {
        const row = charges[index];
        const basis = row?.basis ?? "PER_DAY";
        const type = row?.type ?? "DRIVER_ALLOWANCE";
        const amountError = errors[`charges.${index}.amount`];
        const nameError = errors[`charges.${index}.name`];
        return (
          <fieldset key={field.id} className="space-y-3 rounded-md border border-border p-3">
            <legend className="px-1 text-sm font-medium text-foreground">Charge {index + 1}</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field id={`charge-${index}-type`} label="Charge type" required error={undefined}>
                <Select id={`charge-${index}-type`} {...register(`charges.${index}.type` as const)}>
                  {TRANSPORT_CHARGE_TYPES.map((value) => (
                    <option key={value} value={value}>
                      {CHARGE_TYPE_LABELS[value]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id={`charge-${index}-basis`} label="Charge basis" required error={undefined}>
                <Select
                  id={`charge-${index}-basis`}
                  {...register(`charges.${index}.basis` as const)}
                >
                  {TRANSPORT_CHARGE_BASES.map((value) => (
                    <option key={value} value={value}>
                      {CHARGE_BASIS_LABELS[value]}
                    </option>
                  ))}
                </Select>
              </Field>
              {basis !== "AT_ACTUALS" ? (
                <Field
                  id={`charge-${index}-amount`}
                  label="Charge amount"
                  required
                  error={amountError}
                  hint={`In ${currency}.`}
                >
                  <Input
                    id={`charge-${index}-amount`}
                    inputMode="decimal"
                    {...register(`charges.${index}.amount` as const)}
                    {...controlProps(`charge-${index}-amount`, amountError, true)}
                  />
                </Field>
              ) : null}
              {type === "OTHER" ? (
                <Field id={`charge-${index}-name`} label="Charge name" required error={nameError}>
                  <Input
                    id={`charge-${index}-name`}
                    maxLength={80}
                    {...register(`charges.${index}.name` as const)}
                    {...controlProps(`charge-${index}-name`, nameError, false)}
                  />
                </Field>
              ) : null}
            </div>
            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Remove charge ${index + 1}`}
                onClick={() => remove(index)}
              >
                Remove
              </Button>
            </div>
          </fieldset>
        );
      })}

      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={full}
        onClick={() => append(emptyChargeValues(firstUnusedChargeType(charges ?? [])))}
      >
        Add charge
      </Button>
    </fieldset>
  );
}
