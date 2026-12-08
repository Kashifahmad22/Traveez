import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  DIETARY_NEEDS,
  HOTEL_CATEGORIES,
  MAX_PREFERENCE_INTERESTS,
  MEAL_PLANS,
  putCustomerPreferencesRequestSchema,
  ROOM_PREFERENCES,
  TRANSPORT_PREFERENCES,
  zodIssuesToFieldErrors,
  type CustomerPreferences,
  type PutCustomerPreferencesRequest,
} from "@ghar/contracts";
import { useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/errors";
import { crmApi } from "../../api/crm-api";
import { applyFieldIssues, CrmField, fieldProps } from "../crm-field";
import {
  DIETARY_LABELS,
  HOTEL_LABELS,
  MEAL_LABELS,
  ROOM_LABELS,
  TRANSPORT_LABELS,
} from "../crm-labels";
import { crmKeys } from "../crm-query-keys";
import { isVersionConflict, PREFERENCES_CONFLICT_MESSAGE, crmSaveMessage } from "../crm-messages";

/** Field names of the whole set, as the contract's request schema names them. */
const FIELDS = [
  "hotelCategory",
  "roomPreference",
  "mealPlan",
  "dietary",
  "dietaryNotes",
  "transport",
  "interests",
  "remarks",
] as const;

interface PreferencesFormValues {
  hotelCategory: string;
  roomPreference: string;
  mealPlan: string;
  transport: string;
  dietary: string[];
  dietaryNotes: string;
  interests: { value: string }[];
  remarks: string;
}

function valuesFrom(prefs: CustomerPreferences): PreferencesFormValues {
  return {
    hotelCategory: prefs.hotelCategory ?? "",
    roomPreference: prefs.roomPreference ?? "",
    mealPlan: prefs.mealPlan ?? "",
    transport: prefs.transport ?? "",
    dietary: [...prefs.dietary],
    dietaryNotes: prefs.dietaryNotes ?? "",
    interests: prefs.interests.map((value) => ({ value })),
    remarks: prefs.remarks ?? "",
  };
}

/** The whole set. Empty selects and text send null (or [] for lists): an omitted field is cleared. */
function requestFrom(
  values: PreferencesFormValues,
  expectedVersion: number,
): PutCustomerPreferencesRequest | { issues: { path: string; code: string; message: string }[] } {
  const parsed = putCustomerPreferencesRequestSchema.safeParse({
    expectedVersion,
    hotelCategory: values.hotelCategory || null,
    roomPreference: values.roomPreference || null,
    mealPlan: values.mealPlan || null,
    dietary: values.dietary,
    dietaryNotes: values.dietaryNotes.trim() || null,
    transport: values.transport || null,
    interests: values.interests.map((i) => i.value.trim()).filter((v) => v.length > 0),
    remarks: values.remarks.trim() || null,
  });
  if (!parsed.success) return { issues: zodIssuesToFieldErrors(parsed.error) };
  return parsed.data;
}

/**
 * Edit the whole preference set. Saves with expectedVersion; a 409 means someone else saved first, so
 * the form shows a reload action and nothing is overwritten. The parent keys this form by version.
 */
export function PreferencesForm({
  customerId,
  prefs,
  onDone,
  onCancel,
}: {
  customerId: string;
  prefs: CustomerPreferences;
  onDone: () => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const form = useForm<PreferencesFormValues>({ defaultValues: valuesFrom(prefs) });
  const { register, control, formState, setError, handleSubmit } = form;
  const errors = formState.errors;
  const interests = useFieldArray({ control, name: "interests" });
  const [formError, setFormError] = useState<string | undefined>();
  const [conflict, setConflict] = useState(false);

  const save = useMutation({
    mutationFn: (body: PutCustomerPreferencesRequest) => crmApi.savePreferences(customerId, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: crmKeys.preferences(customerId) });
      void queryClient.invalidateQueries({ queryKey: crmKeys.timelinePrefix(customerId) });
      onDone();
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(undefined);
    setConflict(false);
    const request = requestFrom(values, prefs.version);
    if ("issues" in request) {
      const unmatched = applyFieldIssues(request.issues, FIELDS, setError);
      setFormError(unmatched[0] ?? "Check the highlighted fields.");
      return;
    }
    try {
      await save.mutateAsync(request);
    } catch (error) {
      if (isVersionConflict(error)) {
        setConflict(true);
        return;
      }
      const unmatched =
        error instanceof ApiError ? applyFieldIssues(error.fieldErrors, FIELDS, setError) : [];
      setFormError(unmatched[0] ?? crmSaveMessage(error, PREFERENCES_CONFLICT_MESSAGE));
    }
  });

  const base = `prefs-${customerId}`;
  const hotelId = `${base}-hotel`;
  const roomId = `${base}-room`;
  const mealId = `${base}-meal`;
  const transportId = `${base}-transport`;
  const notesId = `${base}-dietary-notes`;
  const remarksId = `${base}-remarks`;
  const interestsFull = interests.fields.length >= MAX_PREFERENCE_INTERESTS;

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      aria-label="Edit travel preferences"
      className="space-y-6 rounded-md border border-border bg-muted/40 p-4"
    >
      {conflict ? (
        <div role="alert" className="space-y-2 text-sm">
          <p className="font-medium text-danger">{PREFERENCES_CONFLICT_MESSAGE}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              void queryClient.invalidateQueries({ queryKey: crmKeys.preferences(customerId) })
            }
          >
            Reload latest
          </Button>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <CrmField id={hotelId} label="Hotel category" error={errors.hotelCategory?.message}>
          <Select
            {...fieldProps(hotelId, errors.hotelCategory?.message)}
            {...register("hotelCategory")}
          >
            <option value="">Not set</option>
            {HOTEL_CATEGORIES.map((value) => (
              <option key={value} value={value}>
                {HOTEL_LABELS[value]}
              </option>
            ))}
          </Select>
        </CrmField>
        <CrmField id={roomId} label="Room preference" error={errors.roomPreference?.message}>
          <Select
            {...fieldProps(roomId, errors.roomPreference?.message)}
            {...register("roomPreference")}
          >
            <option value="">Not set</option>
            {ROOM_PREFERENCES.map((value) => (
              <option key={value} value={value}>
                {ROOM_LABELS[value]}
              </option>
            ))}
          </Select>
        </CrmField>
        <CrmField id={mealId} label="Meal plan" error={errors.mealPlan?.message}>
          <Select {...fieldProps(mealId, errors.mealPlan?.message)} {...register("mealPlan")}>
            <option value="">Not set</option>
            {MEAL_PLANS.map((value) => (
              <option key={value} value={value}>
                {MEAL_LABELS[value]}
              </option>
            ))}
          </Select>
        </CrmField>
        <CrmField id={transportId} label="Transport" error={errors.transport?.message}>
          <Select
            {...fieldProps(transportId, errors.transport?.message)}
            {...register("transport")}
          >
            <option value="">Not set</option>
            {TRANSPORT_PREFERENCES.map((value) => (
              <option key={value} value={value}>
                {TRANSPORT_LABELS[value]}
              </option>
            ))}
          </Select>
        </CrmField>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-foreground">Dietary needs</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {DIETARY_NEEDS.map((value) => (
            <label key={value} className="flex items-center gap-2 text-sm text-foreground">
              <input type="checkbox" value={value} className="h-4 w-4" {...register("dietary")} />
              {DIETARY_LABELS[value]}
            </label>
          ))}
        </div>
      </fieldset>

      <CrmField
        id={notesId}
        label="Other dietary notes (allergies, for example)"
        error={errors.dietaryNotes?.message}
      >
        <Textarea
          {...fieldProps(notesId, errors.dietaryNotes?.message)}
          {...register("dietaryNotes")}
        />
      </CrmField>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-foreground">
          Interests (up to {MAX_PREFERENCE_INTERESTS})
        </legend>
        {interests.fields.map((field, index) => (
          <div key={field.id} className="flex items-center gap-2">
            <Input
              id={`${base}-interest-${index}`}
              aria-label={`Interest ${index + 1}`}
              autoComplete="off"
              {...register(`interests.${index}.value`)}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Remove interest ${index + 1}`}
              onClick={() => interests.remove(index)}
            >
              Remove
            </Button>
          </div>
        ))}
        {interestsFull ? null : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => interests.append({ value: "" })}
          >
            Add interest
          </Button>
        )}
      </fieldset>

      <CrmField id={remarksId} label="Remarks" error={errors.remarks?.message}>
        <Textarea {...fieldProps(remarksId, errors.remarks?.message)} {...register("remarks")} />
      </CrmField>

      {formError ? (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving..." : "Save preferences"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
