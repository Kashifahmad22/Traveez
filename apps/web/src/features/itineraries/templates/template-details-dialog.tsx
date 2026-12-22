import { useMutation } from "@tanstack/react-query";
import { MAX_ITINERARY_DESTINATIONS, type ItineraryTemplateDetail } from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DestinationChipsField } from "@/features/destinations/picker/destination-chips-field";
import { ApiError } from "@/lib/api/errors";
import { itineraryTemplatesApi, type UpdateTemplateInput } from "../api/templates-api";
import {
  buildDetailPatch,
  detailValuesFrom,
  type DetailField,
  type FormErrors,
  type TemplateDetailValues,
} from "./form-values";
import { templateMutationMessage } from "./messages";

export interface TemplateDetailsDialogProps {
  template: ItineraryTemplateDetail;
  onClose: () => void;
  /** Called with the saved template. The page shows "Template updated.". */
  onSaved: (updated: ItineraryTemplateDetail) => void;
  /** A 409: the dialog closes and the page offers the reload prompt. */
  onConflict: () => void;
}

/**
 * Edit details of a template. Sends only the fields that changed, with the loaded version. No change closes the
 * dialog without a request.
 */
export function TemplateDetailsDialog({
  template,
  onClose,
  onSaved,
  onConflict,
}: TemplateDetailsDialogProps) {
  const ids = {
    name: useId(),
    description: useId(),
    tags: useId(),
    destinations: useId(),
    nights: useId(),
    summary: useId(),
    inclusions: useId(),
    exclusions: useId(),
  };
  const [values, setValues] = useState<TemplateDetailValues>(() => detailValuesFrom(template));
  const [errors, setErrors] = useState<FormErrors<DetailField>>({});
  const [formError, setFormError] = useState<string | undefined>();

  const save = useMutation({
    mutationFn: (body: UpdateTemplateInput) =>
      itineraryTemplatesApi.updateDetails(template.id, body),
    onSuccess: (updated) => onSaved(updated),
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        onConflict();
        return;
      }
      setFormError(templateMutationMessage(error));
    },
  });

  function set<K extends keyof TemplateDetailValues>(field: K, value: TemplateDetailValues[K]) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(undefined);
    const built = buildDetailPatch(values, template);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    if (built.body === undefined) {
      onClose();
      return;
    }
    save.mutate(built.body);
  }

  const described = (field: DetailField, errorId: string) =>
    errors[field] ? { "aria-invalid": true as const, "aria-describedby": errorId } : {};

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title="Edit details"
      description="Dates, travellers and prices are not part of a template."
    >
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="Edit template details">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor={ids.name}>Name</Label>
            <Input
              id={ids.name}
              value={values.name}
              maxLength={120}
              onChange={(e) => set("name", e.target.value)}
              {...described("name", `${ids.name}-error`)}
            />
            <FieldError id={`${ids.name}-error`} message={errors.name} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor={ids.description}>Description</Label>
            <Textarea
              id={ids.description}
              value={values.description}
              maxLength={4000}
              onChange={(e) => set("description", e.target.value)}
              {...described("description", `${ids.description}-error`)}
            />
            <FieldError id={`${ids.description}-error`} message={errors.description} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor={ids.tags}>Tags (comma separated)</Label>
            <Input
              id={ids.tags}
              value={values.tags}
              onChange={(e) => set("tags", e.target.value)}
              {...described("tags", `${ids.tags}-error`)}
            />
            <FieldError id={`${ids.tags}-error`} message={errors.tags} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <DestinationChipsField
              id={ids.destinations}
              values={values.destinations}
              max={MAX_ITINERARY_DESTINATIONS}
              error={errors.destinations}
              onChange={(next) => set("destinations", next)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.nights}>Nights</Label>
            <Input
              id={ids.nights}
              inputMode="numeric"
              value={values.nights}
              onChange={(e) => set("nights", e.target.value)}
              {...described("nights", `${ids.nights}-error`)}
            />
            <FieldError id={`${ids.nights}-error`} message={errors.nights} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor={ids.summary}>Summary</Label>
            <Textarea
              id={ids.summary}
              value={values.summary}
              maxLength={4000}
              onChange={(e) => set("summary", e.target.value)}
              {...described("summary", `${ids.summary}-error`)}
            />
            <FieldError id={`${ids.summary}-error`} message={errors.summary} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.inclusions}>Inclusions</Label>
            <Textarea
              id={ids.inclusions}
              value={values.inclusions}
              placeholder="One per line"
              onChange={(e) => set("inclusions", e.target.value)}
              {...described("inclusions", `${ids.inclusions}-error`)}
            />
            <FieldError id={`${ids.inclusions}-error`} message={errors.inclusions} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.exclusions}>Exclusions</Label>
            <Textarea
              id={ids.exclusions}
              value={values.exclusions}
              placeholder="One per line"
              onChange={(e) => set("exclusions", e.target.value)}
              {...described("exclusions", `${ids.exclusions}-error`)}
            />
            <FieldError id={`${ids.exclusions}-error`} message={errors.exclusions} />
          </div>
        </div>
        {formError ? (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? "Saving..." : "Save changes"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
