import {
  CUSTOMER_SOURCES,
  ENQUIRY_PRIORITIES,
  MAX_ENQUIRY_DESTINATIONS,
  MAX_ENQUIRY_PAX,
  TRIP_TYPES,
  type OwnerCandidate,
} from "@ghar/contracts";
import { useEffect, useState, type ReactNode } from "react";
import type { UseFormReturn } from "react-hook-form";
import { useFieldArray, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { OwnerCandidatePicker } from "@/features/customers/components/owner-candidate-picker";
import { SOURCE_LABELS } from "@/features/customers/labels";
import { enquiriesApi } from "../api/enquiries-api";
import { PRIORITY_LABELS, TRIP_TYPE_LABELS } from "../labels";
import { enquiryKeys } from "../query-keys";
import { derivedNights, type EnquiryFormValues } from "./enquiry-form-values";

export type EnquiryForm = UseFormReturn<EnquiryFormValues>;
/** Message per form field name (child ages: `childAges.<index>`). */
export type FormErrors = Partial<Record<string, string>>;

/** Label, hint, control and error text for one field. */
export function Field({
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
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {children}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

/** Accessibility attributes that tie a control to its hint and error text. */
export function controlProps(id: string, error: string | undefined, hasHint = false) {
  const describedBy = [hasHint ? `${id}-hint` : undefined, error ? `${id}-error` : undefined]
    .filter(Boolean)
    .join(" ");
  return {
    "aria-invalid": error ? (true as const) : undefined,
    "aria-describedby": describedBy || undefined,
  };
}

/** A group of fields with a legend, so screen readers announce each section. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-4 rounded-md border border-border bg-surface p-4">
      <legend className="px-1 text-base font-semibold text-foreground">{title}</legend>
      {children}
    </fieldset>
  );
}

/** Destinations: each one is a removable chip. Between 1 and 10 are required by the contract. */
export function DestinationsField({
  form,
  error,
}: {
  form: EnquiryForm;
  error: string | undefined;
}) {
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "destinations" });
  const [draft, setDraft] = useState("");
  const full = fields.length >= MAX_ENQUIRY_DESTINATIONS;

  function addDraft() {
    const value = draft.trim();
    if (value === "" || full) return;
    append({ value });
    setDraft("");
  }

  return (
    <div className="space-y-2">
      <Label htmlFor="enquiry-destination-new">Destinations</Label>
      <p id="enquiry-destinations-hint" className="text-xs text-muted-foreground">
        Add up to {MAX_ENQUIRY_DESTINATIONS} places, one at a time.
      </p>
      {fields.length > 0 ? (
        <ul aria-label="Destinations chosen" className="flex flex-wrap gap-2">
          {fields.map((field, index) => (
            <li
              key={field.id}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-3 py-1 text-sm"
            >
              <span>{field.value}</span>
              <button
                type="button"
                className="ml-1 rounded px-1 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                aria-label={`Remove ${field.value}`}
                onClick={() => remove(index)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-2">
        <Input
          id="enquiry-destination-new"
          type="text"
          maxLength={100}
          value={draft}
          placeholder="For example Goa"
          disabled={full}
          aria-describedby="enquiry-destinations-hint"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              addDraft();
            }
          }}
        />
        <Button type="button" variant="outline" disabled={full} onClick={addDraft}>
          Add
        </Button>
      </div>
      <FieldError id="enquiry-destinations-error" message={error} />
    </div>
  );
}

/** Trip type, starting city, dates and nights. Nights follow the dates when both are set. */
export function TripFields({ form, errors }: { form: EnquiryForm; errors: FormErrors }) {
  const { register, setValue, control } = form;
  const travelStart = useWatch({ control, name: "travelStart" });
  const travelEnd = useWatch({ control, name: "travelEnd" });
  const derived = derivedNights({ travelStart, travelEnd });

  useEffect(() => {
    if (derived !== undefined) setValue("nights", String(derived));
  }, [derived, setValue]);

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="enquiry-trip-type" label="Trip type" error={errors.tripType}>
          <Select
            id="enquiry-trip-type"
            {...controlProps("enquiry-trip-type", errors.tripType)}
            {...register("tripType")}
          >
            {TRIP_TYPES.map((type) => (
              <option key={type} value={type}>
                {TRIP_TYPE_LABELS[type]}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="enquiry-starting-city" label="Starting city" error={errors.startingCity}>
          <Input
            id="enquiry-starting-city"
            maxLength={100}
            {...controlProps("enquiry-starting-city", errors.startingCity)}
            {...register("startingCity")}
          />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field id="enquiry-travel-start" label="Travel start" error={errors.travelStart}>
          <Input
            id="enquiry-travel-start"
            type="date"
            {...controlProps("enquiry-travel-start", errors.travelStart)}
            {...register("travelStart")}
          />
        </Field>
        <Field id="enquiry-travel-end" label="Travel end" error={errors.travelEnd}>
          <Input
            id="enquiry-travel-end"
            type="date"
            {...controlProps("enquiry-travel-end", errors.travelEnd)}
            {...register("travelEnd")}
          />
        </Field>
        <Field
          id="enquiry-nights"
          label="Nights"
          error={errors.nights}
          hint={
            derived !== undefined
              ? "Worked out from the travel dates."
              : "Enter the nights when the dates are not both set."
          }
        >
          <Input
            id="enquiry-nights"
            type="number"
            inputMode="numeric"
            min={1}
            max={90}
            readOnly={derived !== undefined}
            className={derived !== undefined ? "bg-muted" : undefined}
            {...controlProps("enquiry-nights", errors.nights, true)}
            {...register("nights")}
          />
        </Field>
      </div>
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="h-4 w-4 accent-accent focus-visible:outline-2 focus-visible:outline-ring"
          {...register("flexibleDates")}
        />
        Dates are flexible
      </label>
    </>
  );
}

/** Adults and infants as counts; children as a count that reveals one age field per child. */
export function TravellerFields({ form, errors }: { form: EnquiryForm; errors: FormErrors }) {
  const { register, control } = form;
  const { fields, append, remove } = useFieldArray({ control, name: "childAges" });

  /** Adds or removes rows in one step: `fields` is a snapshot for this event, so no loop over it. */
  function setChildCount(next: number) {
    const target = Math.min(
      Math.max(Number.isFinite(next) ? Math.trunc(next) : 0, 0),
      MAX_ENQUIRY_PAX,
    );
    const current = fields.length;
    if (target > current) {
      for (let i = current; i < target; i += 1) append({ age: "" });
    } else if (target < current) {
      remove(Array.from({ length: current - target }, (_, i) => target + i));
    }
  }

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field id="enquiry-adults" label="Adults" error={errors.adults}>
          <Input
            id="enquiry-adults"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_ENQUIRY_PAX}
            {...controlProps("enquiry-adults", errors.adults)}
            {...register("adults")}
          />
        </Field>
        <Field id="enquiry-children" label="Children" error={errors.childCount}>
          <Input
            id="enquiry-children"
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_ENQUIRY_PAX}
            value={fields.length}
            onChange={(event) => setChildCount(Number(event.target.value))}
          />
        </Field>
        <Field id="enquiry-infants" label="Infants" error={errors.infants}>
          <Input
            id="enquiry-infants"
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_ENQUIRY_PAX}
            {...controlProps("enquiry-infants", errors.infants)}
            {...register("infants")}
          />
        </Field>
      </div>
      {fields.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-3">
          {fields.map((field, index) => {
            const id = `enquiry-child-age-${index}`;
            const error = errors[`childAges.${index}`];
            return (
              <Field key={field.id} id={id} label={`Age of child ${index + 1}`} error={error}>
                <Input
                  id={id}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={17}
                  {...controlProps(id, error)}
                  {...register(`childAges.${index}.age`)}
                />
              </Field>
            );
          })}
        </div>
      ) : null}
    </>
  );
}

/** Budget (rupees, converted to paise on save), source and priority. */
export function BudgetSourceFields({ form, errors }: { form: EnquiryForm; errors: FormErrors }) {
  const { register } = form;
  const budgetError = errors.budgetPaise ?? errors.budget;
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Field
        id="enquiry-budget"
        label="Budget (₹)"
        error={budgetError}
        hint="The customer's own budget. Leave blank if not stated."
      >
        <Input
          id="enquiry-budget"
          type="text"
          inputMode="decimal"
          placeholder="1,25,000"
          {...controlProps("enquiry-budget", budgetError, true)}
          {...register("budget")}
        />
      </Field>
      <Field id="enquiry-source" label="Source" error={errors.source}>
        <Select
          id="enquiry-source"
          {...controlProps("enquiry-source", errors.source)}
          {...register("source")}
        >
          <option value="">Not recorded</option>
          {CUSTOMER_SOURCES.map((source) => (
            <option key={source} value={source}>
              {SOURCE_LABELS[source]}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="enquiry-priority" label="Priority" error={errors.priority}>
        <Select
          id="enquiry-priority"
          {...controlProps("enquiry-priority", errors.priority)}
          {...register("priority")}
        >
          {ENQUIRY_PRIORITIES.map((priority) => (
            <option key={priority} value={priority}>
              {PRIORITY_LABELS[priority]}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

/** Owner on create. Shown only to holders of enquiries.assign; the server re-checks the choice (D-067). */
export function OwnerField({
  value,
  onChange,
  error,
}: {
  value: OwnerCandidate | undefined;
  onChange: (next: OwnerCandidate | undefined) => void;
  error: string | undefined;
}) {
  return (
    <OwnerCandidatePicker
      recordLabel="this enquiry"
      label="Owner (defaults to you)"
      value={value}
      onChange={onChange}
      load={(q, page, signal) => enquiriesApi.ownerCandidates(q, page, signal)}
      queryKeyFor={(q) => enquiryKeys.ownerCandidates(q)}
      error={error}
    />
  );
}
