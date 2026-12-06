import { MAX_ALTERNATE_PHONES } from "@ghar/contracts";
import { useFieldArray, type UseFormReturn } from "react-hook-form";
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { CUSTOMER_SOURCE_OPTIONS, TYPE_OPTIONS } from "./form-options";
import {
  ALTERNATE_LIMIT_TEXT,
  TAG_LIMIT_TEXT,
  type CustomerFormValues,
} from "./customer-form-values";

/** The inputs shared by create and edit. Every control has a visible label and its own error text. */
export function CustomerFormFields({
  form,
  ownerSlot,
  phoneSlot,
}: {
  form: UseFormReturn<CustomerFormValues>;
  /** Rendered under the primary phone (lookup panel on create). */
  phoneSlot?: ReactNode;
  /** The owner picker, rendered only when the caller may assign customers. */
  ownerSlot?: ReactNode;
}) {
  const { register, formState, control } = form;
  const errors = formState.errors;
  const alternates = useFieldArray({ control, name: "alternatePhones" });

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field id="customer-type" label="Customer type" error={errors.type?.message}>
        <Select
          id="customer-type"
          aria-invalid={errors.type ? true : undefined}
          {...register("type")}
        >
          {TYPE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="customer-display-name" label="Name" error={errors.displayName?.message}>
        <Input
          id="customer-display-name"
          autoComplete="off"
          maxLength={200}
          aria-invalid={errors.displayName ? true : undefined}
          {...register("displayName")}
        />
      </Field>

      <div className="space-y-2 sm:col-span-2">
        <Field
          id="customer-phone"
          label="Primary phone"
          error={errors.phone?.message}
          hint="Indian numbers: 10 digits, or start with +91 or 00. Spaces and dashes are fine."
        >
          <Input
            id="customer-phone"
            type="tel"
            autoComplete="off"
            inputMode="tel"
            maxLength={64}
            aria-invalid={errors.phone ? true : undefined}
            {...register("phone")}
          />
        </Field>
        {phoneSlot}
      </div>

      <fieldset className="space-y-3 sm:col-span-2">
        <legend className="text-sm font-medium text-foreground">Alternate phones</legend>
        <p className="text-xs text-muted-foreground">{ALTERNATE_LIMIT_TEXT}</p>
        {alternates.fields.map((row, index) => (
          <div key={row.id} className="flex items-end gap-2">
            <div className="flex-1">
              <Field
                id={`customer-alt-${index}`}
                label={`Alternate phone ${index + 1}`}
                error={errors.alternatePhones?.[index]?.value?.message}
              >
                <Input
                  id={`customer-alt-${index}`}
                  type="tel"
                  autoComplete="off"
                  inputMode="tel"
                  maxLength={64}
                  aria-invalid={errors.alternatePhones?.[index]?.value ? true : undefined}
                  {...register(`alternatePhones.${index}.value`)}
                />
              </Field>
            </div>
            <Button
              type="button"
              variant="outline"
              aria-label={`Remove alternate phone ${index + 1}`}
              onClick={() => alternates.remove(index)}
            >
              Remove
            </Button>
          </div>
        ))}
        {alternates.fields.length < MAX_ALTERNATE_PHONES ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => alternates.append({ value: "" })}
          >
            Add alternate number
          </Button>
        ) : null}
      </fieldset>

      <Field id="customer-email" label="Email (optional)" error={errors.email?.message}>
        <Input
          id="customer-email"
          type="email"
          autoComplete="off"
          maxLength={254}
          aria-invalid={errors.email ? true : undefined}
          {...register("email")}
        />
      </Field>
      <Field id="customer-city" label="City (optional)" error={errors.city?.message}>
        <Input
          id="customer-city"
          autoComplete="off"
          maxLength={100}
          aria-invalid={errors.city ? true : undefined}
          {...register("city")}
        />
      </Field>
      <Field
        id="customer-country"
        label="Country code"
        error={errors.country?.message}
        hint="ISO 3166-1 alpha-2, for example IN."
      >
        <Input
          id="customer-country"
          autoComplete="off"
          maxLength={2}
          aria-invalid={errors.country ? true : undefined}
          {...register("country")}
        />
      </Field>
      <Field
        id="customer-state"
        label="GST state code (Indian customers only)"
        error={errors.stateCode?.message}
        hint="Two digits, for example 27 for Maharashtra."
      >
        <Input
          id="customer-state"
          inputMode="numeric"
          autoComplete="off"
          maxLength={2}
          aria-invalid={errors.stateCode ? true : undefined}
          {...register("stateCode")}
        />
      </Field>
      <Field
        id="customer-gstin"
        label="GSTIN (Indian customers only, optional)"
        error={errors.gstin?.message}
      >
        <Input
          id="customer-gstin"
          autoComplete="off"
          maxLength={15}
          aria-invalid={errors.gstin ? true : undefined}
          {...register("gstin")}
        />
      </Field>
      <Field id="customer-source" label="Source (optional)" error={errors.source?.message}>
        <Select
          id="customer-source"
          aria-invalid={errors.source ? true : undefined}
          {...register("source")}
        >
          <option value="">Not recorded</option>
          {CUSTOMER_SOURCE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        id="customer-tags"
        label="Tags (optional)"
        error={errors.tags?.message}
        hint={TAG_LIMIT_TEXT}
      >
        <Input
          id="customer-tags"
          autoComplete="off"
          aria-invalid={errors.tags ? true : undefined}
          {...register("tags")}
        />
      </Field>
      {ownerSlot ? <div className="sm:col-span-2">{ownerSlot}</div> : null}
    </div>
  );
}

/**
 * A label, the control, an optional hint and the error text. The control gets aria-describedby pointing at
 * the hint and the error, so a screen reader announces both with the field.
 */
function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error: string | undefined;
  hint?: string;
  children: ReactNode;
}) {
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy =
    [hint ? hintId : undefined, error ? errorId : undefined].filter(Boolean).join(" ") || undefined;
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {isValidElement<{ "aria-describedby"?: string | undefined }>(children)
        ? cloneElement(children as ReactElement<{ "aria-describedby"?: string | undefined }>, {
            "aria-describedby": describedBy,
          })
        : children}
      {hint ? (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      <FieldError id={errorId} message={error} />
    </div>
  );
}
