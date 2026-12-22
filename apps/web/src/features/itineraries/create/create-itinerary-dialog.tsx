import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  hasPermission,
  MAX_ITINERARY_DESTINATIONS,
  permissionKey,
  type EnquiryDetail,
  type ItineraryTemplateSummary,
} from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { DestinationChipsField } from "@/features/destinations/picker/destination-chips-field";
import { itinerariesApi } from "../api/itineraries-api";
import { itineraryKeys } from "../query-keys";
import { createFromTemplateMessage } from "../templates/messages";
import { TemplatePicker } from "./template-picker";
import {
  buildCreateBody,
  prefillCreateValues,
  type CreateErrors,
  type CreateValues,
} from "./create-values";
import { itineraryEditorPath } from "../paths";

/** A template chosen in the dialog, with what it replaced so that removing it can put that back. */
interface TemplateChoice {
  template: ItineraryTemplateSummary;
  before: { destinations: string[]; nights: string };
  applied: { destinations: boolean; nights: boolean };
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** Values with the template's prefilled destinations and nights replaced by what they held before, where unchanged. */
function revertTemplate(values: CreateValues, choice: TemplateChoice): CreateValues {
  const { template, before, applied } = choice;
  return {
    ...values,
    ...(applied.destinations && sameList(values.destinations, template.destinations)
      ? { destinations: [...before.destinations] }
      : {}),
    ...(applied.nights && values.nights === String(template.nights)
      ? { nights: before.nights }
      : {}),
  };
}

export interface CreateItineraryDialogProps {
  enquiry: EnquiryDetail;
  onClose: () => void;
}

/**
 * New option for an enquiry. Prefilled from the enquiry (destinations, dates, nights, pax) and checked with the
 * contract schema before sending. On success the new option's editor opens.
 */
export function CreateItineraryDialog({ enquiry, onClose }: CreateItineraryDialogProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [values, setValues] = useState<CreateValues>(() => prefillCreateValues(enquiry));
  const [errors, setErrors] = useState<CreateErrors>({});
  const [formError, setFormError] = useState<string | undefined>();
  const user = useAuthenticatedUser();
  const canUseTemplates = hasPermission(user, permissionKey("itineraries", "view"));
  const [choice, setChoice] = useState<TemplateChoice | undefined>();
  const template = choice?.template;
  // Destinations and nights follow the template only until the user changes them.
  const [touched, setTouched] = useState({ destinations: false, nights: false });
  const ids = {
    templateId: useId(),
    title: useId(),
    destinations: useId(),
    travelStart: useId(),
    travelEnd: useId(),
    nights: useId(),
    adults: useId(),
    childAges: useId(),
    infants: useId(),
    summary: useId(),
  };

  const create = useMutation({
    mutationFn: (body: Parameters<typeof itinerariesApi.create>[0]) => itinerariesApi.create(body),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: itineraryKeys.lists });
      queryClient.setQueryData(itineraryKeys.detail(created.id), created);
      navigate(itineraryEditorPath(created.id));
    },
    onError: (error) => setFormError(createFromTemplateMessage(error)),
  });

  function set<K extends keyof CreateValues>(field: K, value: CreateValues[K]) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    if (field === "destinations") setTouched((t) => ({ ...t, destinations: true }));
    if (field === "nights") setTouched((t) => ({ ...t, nights: true }));
  }

  const datesSet = values.travelStart !== "" || values.travelEnd !== "";
  // With travel dates on the form, the enquiry's dates win: nights are never prefilled, and a note says so.
  const nightsNote =
    template && datesSet && values.nights !== String(template.nights)
      ? `This template was planned for ${template.nights} nights; this option keeps the enquiry's dates.`
      : undefined;

  /** Choosing a template prefills destinations (unless changed) and nights (only without travel dates). */
  function chooseTemplate(chosen: ItineraryTemplateSummary) {
    const base = choice ? revertTemplate(values, choice) : values;
    const baseHasDates = base.travelStart !== "" || base.travelEnd !== "";
    const applied = {
      destinations: !touched.destinations,
      nights: !baseHasDates && !touched.nights,
    };
    setValues({
      ...base,
      ...(applied.destinations ? { destinations: [...chosen.destinations] } : {}),
      ...(applied.nights ? { nights: String(chosen.nights) } : {}),
    });
    setChoice({
      template: chosen,
      before: { destinations: base.destinations, nights: base.nights },
      applied,
    });
    setFormError(undefined);
  }

  /** Removing the template restores only the values it still holds. */
  function removeTemplate() {
    if (choice) setValues(revertTemplate(values, choice));
    setChoice(undefined);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(undefined);
    const result = buildCreateBody(values, enquiry.id, template?.id);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    create.mutate(result.body);
  }

  const described = (field: keyof CreateValues, errorId: string) =>
    errors[field] ? { "aria-invalid": true as const, "aria-describedby": errorId } : {};

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title="New itinerary option"
      description="Starts from the enquiry's trip. You can change everything in the editor."
    >
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="New itinerary option">
        <div className="grid gap-4 sm:grid-cols-2">
          {canUseTemplates ? (
            <div className="sm:col-span-2">
              <TemplatePicker
                id={ids.templateId}
                selected={template}
                note={nightsNote}
                onChoose={chooseTemplate}
                onClear={removeTemplate}
              />
            </div>
          ) : null}
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor={ids.title}>Option title</Label>
            <Input
              id={ids.title}
              value={values.title}
              maxLength={200}
              onChange={(e) => set("title", e.target.value)}
              {...described("title", `${ids.title}-error`)}
            />
            <FieldError id={`${ids.title}-error`} message={errors.title} />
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
            <Label htmlFor={ids.travelStart}>Start date</Label>
            <Input
              id={ids.travelStart}
              type="date"
              value={values.travelStart}
              onChange={(e) => set("travelStart", e.target.value)}
              {...described("travelStart", `${ids.travelStart}-error`)}
            />
            <FieldError id={`${ids.travelStart}-error`} message={errors.travelStart} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.travelEnd}>End date</Label>
            <Input
              id={ids.travelEnd}
              type="date"
              value={values.travelEnd}
              onChange={(e) => set("travelEnd", e.target.value)}
              {...described("travelEnd", `${ids.travelEnd}-error`)}
            />
            <FieldError id={`${ids.travelEnd}-error`} message={errors.travelEnd} />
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
          <div className="space-y-1.5">
            <Label htmlFor={ids.adults}>Adults</Label>
            <Input
              id={ids.adults}
              inputMode="numeric"
              value={values.adults}
              onChange={(e) => set("adults", e.target.value)}
              {...described("adults", `${ids.adults}-error`)}
            />
            <FieldError id={`${ids.adults}-error`} message={errors.adults} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.childAges}>Child ages (comma separated)</Label>
            <Input
              id={ids.childAges}
              value={values.childAges}
              onChange={(e) => set("childAges", e.target.value)}
              {...described("childAges", `${ids.childAges}-error`)}
            />
            <FieldError id={`${ids.childAges}-error`} message={errors.childAges} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.infants}>Infants</Label>
            <Input
              id={ids.infants}
              inputMode="numeric"
              value={values.infants}
              onChange={(e) => set("infants", e.target.value)}
              {...described("infants", `${ids.infants}-error`)}
            />
            <FieldError id={`${ids.infants}-error`} message={errors.infants} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor={ids.summary}>Summary (optional)</Label>
            <Textarea
              id={ids.summary}
              value={values.summary}
              maxLength={4000}
              onChange={(e) => set("summary", e.target.value)}
            />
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
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? "Creating..." : "Create option"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
