import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MAX_ITINERARY_DESTINATIONS, type ItineraryDetail } from "@ghar/contracts";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DestinationChipsField } from "@/features/destinations/picker/destination-chips-field";
import { ApiError } from "@/lib/api/errors";
import { itinerariesApi, type UpdateItineraryInput } from "../api/itineraries-api";
import { issueField } from "../form-parse";
import { itineraryMutationMessage } from "../messages";
import { itineraryKeys } from "../query-keys";
import { ConflictNotice } from "./conflict-notice";
import {
  buildHeaderPatch,
  headerValuesFrom,
  type HeaderErrors,
  type HeaderField,
  type HeaderValues,
} from "./header-values";

const FIELDS: readonly HeaderField[] = [
  "title",
  "destinations",
  "travelStart",
  "travelEnd",
  "nights",
  "adults",
  "childAges",
  "infants",
  "summary",
  "inclusions",
  "exclusions",
];

export interface HeaderFormProps {
  itinerary: ItineraryDetail;
  readOnly: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onReload: () => void;
}

/** Title, destinations, dates, nights, pax, summary and the inclusion and exclusion lists. Saved with PATCH. */
export function HeaderForm({ itinerary, readOnly, onDirtyChange, onReload }: HeaderFormProps) {
  const queryClient = useQueryClient();
  const [values, setValues] = useState<HeaderValues>(() => headerValuesFrom(itinerary));
  const [baseline, setBaseline] = useState(() => JSON.stringify(headerValuesFrom(itinerary)));
  const [errors, setErrors] = useState<HeaderErrors>({});
  const [formMessage, setFormMessage] = useState<string | undefined>();
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const dirty = JSON.stringify(values) !== baseline;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const save = useMutation({
    mutationFn: (body: UpdateItineraryInput) => itinerariesApi.updateHeader(itinerary.id, body),
    onSuccess: (updated) => {
      queryClient.setQueryData(itineraryKeys.detail(updated.id), updated);
      void queryClient.invalidateQueries({ queryKey: itineraryKeys.lists });
      const next = headerValuesFrom(updated);
      setValues(next);
      setBaseline(JSON.stringify(next));
      setConflict(false);
      setNotice("Option details saved.");
    },
    onError: (error) => {
      setNotice(undefined);
      if (error instanceof ApiError && error.status === 409) {
        setConflict(true);
        return;
      }
      const fromServer: HeaderErrors = {};
      if (error instanceof ApiError) {
        for (const f of error.fieldErrors) {
          const field = issueField(f.path, FIELDS);
          if (field !== "form") fromServer[field] ??= f.message;
        }
      }
      setErrors(fromServer);
      setFormMessage(itineraryMutationMessage(error));
    },
  });

  function set<K extends HeaderField>(field: K, value: HeaderValues[K]) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setNotice(undefined);
  }

  function submit() {
    setFormMessage(undefined);
    setConflict(false);
    setNotice(undefined);
    const built = buildHeaderPatch(values, itinerary.version);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    save.mutate(built.body);
  }

  const disabled = readOnly || save.isPending;
  const describe = (field: HeaderField) => ({
    "aria-invalid": errors[field] ? true : undefined,
    "aria-describedby": errors[field] ? `${field}-error` : undefined,
  });

  return (
    <section aria-labelledby="option-details-heading" className="space-y-4">
      <h2 id="option-details-heading" className="text-lg font-semibold text-foreground">
        Option details
      </h2>
      <form
        noValidate
        aria-label="Option details"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="space-y-4"
      >
        <fieldset disabled={disabled} className="grid gap-4 sm:grid-cols-2">
          <Field id="title" label="Option title" error={errors.title} className="sm:col-span-2">
            <Input
              id="title"
              value={values.title}
              maxLength={200}
              {...describe("title")}
              onChange={(e) => set("title", e.target.value)}
            />
          </Field>
          <div className="sm:col-span-2">
            <DestinationChipsField
              id="destinations"
              values={values.destinations}
              max={MAX_ITINERARY_DESTINATIONS}
              error={errors.destinations}
              onChange={(next) => set("destinations", next)}
            />
          </div>
          <Field id="travelStart" label="Start date" error={errors.travelStart}>
            <Input
              id="travelStart"
              type="date"
              value={values.travelStart}
              {...describe("travelStart")}
              onChange={(e) => set("travelStart", e.target.value)}
            />
          </Field>
          <Field id="travelEnd" label="End date" error={errors.travelEnd}>
            <Input
              id="travelEnd"
              type="date"
              value={values.travelEnd}
              {...describe("travelEnd")}
              onChange={(e) => set("travelEnd", e.target.value)}
            />
          </Field>
          <Field id="nights" label="Nights" error={errors.nights}>
            <Input
              id="nights"
              inputMode="numeric"
              value={values.nights}
              {...describe("nights")}
              onChange={(e) => set("nights", e.target.value)}
            />
          </Field>
          <Field id="adults" label="Adults" error={errors.adults}>
            <Input
              id="adults"
              inputMode="numeric"
              value={values.adults}
              {...describe("adults")}
              onChange={(e) => set("adults", e.target.value)}
            />
          </Field>
          <Field id="childAges" label="Child ages (comma separated)" error={errors.childAges}>
            <Input
              id="childAges"
              value={values.childAges}
              {...describe("childAges")}
              onChange={(e) => set("childAges", e.target.value)}
            />
          </Field>
          <Field id="infants" label="Infants" error={errors.infants}>
            <Input
              id="infants"
              inputMode="numeric"
              value={values.infants}
              {...describe("infants")}
              onChange={(e) => set("infants", e.target.value)}
            />
          </Field>
          <Field id="summary" label="Summary" error={errors.summary} className="sm:col-span-2">
            <Textarea
              id="summary"
              value={values.summary}
              maxLength={4000}
              {...describe("summary")}
              onChange={(e) => set("summary", e.target.value)}
            />
          </Field>
          <Field id="inclusions" label="Inclusions (one per line)" error={errors.inclusions}>
            <Textarea
              id="inclusions"
              value={values.inclusions}
              {...describe("inclusions")}
              onChange={(e) => set("inclusions", e.target.value)}
            />
          </Field>
          <Field id="exclusions" label="Exclusions (one per line)" error={errors.exclusions}>
            <Textarea
              id="exclusions"
              value={values.exclusions}
              {...describe("exclusions")}
              onChange={(e) => set("exclusions", e.target.value)}
            />
          </Field>
        </fieldset>
        {conflict ? <ConflictNotice onReload={onReload} /> : null}
        {formMessage ? (
          <p role="alert" className="text-sm text-danger">
            {formMessage}
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="text-sm text-success">
            {notice}
          </p>
        ) : null}
        {readOnly ? null : (
          <div>
            <Button type="submit" disabled={!dirty || save.isPending}>
              {save.isPending ? "Saving..." : "Save option details"}
            </Button>
          </div>
        )}
      </form>
    </section>
  );
}

function Field({
  id,
  label,
  error,
  className,
  children,
}: {
  id: string;
  label: string;
  error: string | undefined;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`space-y-1.5 ${className ?? ""}`}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}
