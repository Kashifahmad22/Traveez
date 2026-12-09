import { useQueryClient } from "@tanstack/react-query";
import { HOTEL_CATEGORIES, MEAL_PLANS, type HotelDetail } from "@ghar/contracts";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/errors";
import { hotelsApi } from "../api/catalog-api";
import { catalogKeys } from "../query-keys";
import { HOTEL_CATEGORY_LABELS, MEAL_PLAN_LABELS } from "../labels";
import { catalogMutationMessage } from "../messages";
import { Field, FormSection, TextField, controlProps } from "../shared/form-field";
import {
  errorsByField,
  formLevelMessage,
  issuesFromApi,
  type FormIssue,
} from "../shared/form-issues";
import { SupplierPicker } from "../shared/supplier-picker";
import {
  HOTEL_FORM_FIELDS,
  emptyHotelFormValues,
  hotelFormValues,
  planHotelCreate,
  planHotelUpdate,
  type HotelFormField,
  type HotelFormValues,
} from "./hotel-form-values";

export interface HotelFormProps {
  /** Present in edit mode. The form plans its save against this record and its version. */
  hotel?: HotelDetail;
  onSaved: (hotel: HotelDetail) => void;
  onCancel: () => void;
  /** Reloads the record after a version conflict; the parent remounts the form with the new values. */
  onReload?: () => void;
}

type Errors = Partial<Record<HotelFormField, string>>;

/**
 * Create and edit a hotel property (ENG-1). Plans come from hotel-form-values; the server's field errors
 * land on the same fields. Only the supplier link, the name and the city are required on the form itself.
 */
export function HotelForm({ hotel, onSaved, onCancel, onReload }: HotelFormProps) {
  const queryClient = useQueryClient();
  // The record the form opened with: its version guards the save, even if a later refetch changes props.
  const [baseline] = useState(hotel);
  const form = useForm<HotelFormValues>({
    defaultValues: baseline ? hotelFormValues(baseline) : emptyHotelFormValues(),
  });
  const { control, register, handleSubmit, formState } = form;
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | undefined>();
  const [conflict, setConflict] = useState(false);

  function applyIssues(issues: readonly FormIssue<HotelFormField>[]) {
    setErrors(errorsByField(issues));
    const formLevel = formLevelMessage(issues);
    setFormError(formLevel ?? (issues.length > 0 ? "Check the highlighted fields." : undefined));
  }

  function handleSaveError(error: unknown) {
    if (error instanceof ApiError && error.status === 409) {
      setConflict(true);
      setFormError(catalogMutationMessage(error));
      return;
    }
    if (error instanceof ApiError && error.status === 400 && error.fieldErrors.length > 0) {
      const issues = issuesFromApi(error.fieldErrors, HOTEL_FORM_FIELDS);
      setErrors(errorsByField(issues));
      setFormError(
        formLevelMessage(issues) ??
          (issues.some((issue) => issue.field !== "form")
            ? "Check the highlighted fields."
            : catalogMutationMessage(error)),
      );
      return;
    }
    if (baseline && error instanceof ApiError && error.status === 422) {
      // A rule failure (archived record or supplier): reload the record so the page matches the server.
      void queryClient.invalidateQueries({ queryKey: catalogKeys.hotels.detail(baseline.id) });
    }
    setFormError(catalogMutationMessage(error));
  }

  const onSubmit = handleSubmit(async (values) => {
    setFormError(undefined);
    setErrors({});
    setConflict(false);
    const plan = baseline ? planHotelUpdate(values, baseline) : planHotelCreate(values);
    if (!plan.ok) {
      applyIssues(plan.issues);
      return;
    }
    if (plan.kind === "unchanged") {
      if (baseline) onSaved(baseline);
      return;
    }
    try {
      const saved =
        plan.kind === "create"
          ? await hotelsApi.create(plan.body)
          : await hotelsApi.update(baseline?.id ?? "", plan.body);
      queryClient.setQueryData(catalogKeys.hotels.detail(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: catalogKeys.hotels.lists });
      void queryClient.invalidateQueries({ queryKey: catalogKeys.selection.root });
      onSaved(saved);
    } catch (error) {
      handleSaveError(error);
    }
  });

  const editing = baseline !== undefined;
  const submitLabel = formState.isSubmitting
    ? "Saving..."
    : editing
      ? "Save changes"
      : "Create hotel";

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      aria-label={editing ? "Edit hotel property" : "New hotel property"}
      className="space-y-6"
    >
      <FormSection title="Basics">
        <Controller
          control={control}
          name="supplierId"
          render={({ field }) => (
            <div className="sm:col-span-2">
              <SupplierPicker
                id="hotel-supplier-picker"
                label="Hotel supplier"
                family="hotel"
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                error={errors.supplierId}
                required
                current={
                  baseline
                    ? {
                        id: baseline.supplier.id,
                        name: baseline.supplier.name,
                        archived: baseline.supplier.archived,
                      }
                    : undefined
                }
                hint="Only active hotel suppliers you can see are listed."
              />
            </div>
          )}
        />
        <TextField
          id="hotel-name"
          label="Hotel name"
          error={errors.name}
          required
          register={register("name")}
          maxLength={200}
          wide
        />
        <Field id="hotel-star" label="Category" error={errors.starCategory}>
          <Select
            id="hotel-star"
            {...controlProps("hotel-star", errors.starCategory, false)}
            {...register("starCategory")}
          >
            <option value="">Not set</option>
            {HOTEL_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {HOTEL_CATEGORY_LABELS[category]}
              </option>
            ))}
          </Select>
        </Field>
        <TextField
          id="hotel-address"
          label="Address"
          error={errors.addressLine}
          register={register("addressLine")}
          maxLength={300}
          wide
        />
        <TextField
          id="hotel-city"
          label="City"
          error={errors.city}
          required
          register={register("city")}
          maxLength={100}
        />
        <TextField
          id="hotel-state"
          label="State code"
          error={errors.stateCode}
          hint="Two digits, e.g. 07 for Delhi. Optional."
          register={register("stateCode")}
          inputMode="numeric"
          maxLength={2}
        />
        <TextField
          id="hotel-country"
          label="Country"
          error={errors.country}
          hint="Two letters, e.g. IN."
          register={register("country")}
          maxLength={2}
        />
      </FormSection>

      <FormSection title="Contact and stay">
        <TextField
          id="hotel-phone"
          label="Phone"
          error={errors.contactPhone}
          hint="Indian mobile or international format, e.g. +91 98765 43210."
          register={register("contactPhone")}
          inputMode="tel"
        />
        <TextField
          id="hotel-email"
          label="Email"
          error={errors.contactEmail}
          register={register("contactEmail")}
          type="email"
        />
        <TextField
          id="hotel-check-in"
          label="Check-in time"
          error={errors.checkInTime}
          hint="24-hour, e.g. 14:00."
          register={register("checkInTime")}
          maxLength={5}
        />
        <TextField
          id="hotel-check-out"
          label="Check-out time"
          error={errors.checkOutTime}
          hint="24-hour, e.g. 11:00."
          register={register("checkOutTime")}
          maxLength={5}
        />
        <Field
          id="hotel-description"
          label="Description"
          error={errors.description}
          hint="Shown to sales staff when they pick the hotel for an itinerary."
          wide
        >
          <Textarea
            id="hotel-description"
            rows={3}
            maxLength={4000}
            {...controlProps("hotel-description", errors.description, true)}
            {...register("description")}
          />
        </Field>
        <Field
          id="hotel-amenities"
          label="Amenities"
          error={errors.amenities}
          hint="Separate with commas or new lines. Up to 30."
          wide
        >
          <Textarea
            id="hotel-amenities"
            rows={2}
            {...controlProps("hotel-amenities", errors.amenities, true)}
            {...register("amenities")}
          />
        </Field>
        <Controller
          control={control}
          name="mealPlans"
          render={({ field }) => (
            <fieldset
              className="space-y-2 sm:col-span-2"
              aria-describedby={errors.mealPlans ? "hotel-meal-plans-error" : undefined}
            >
              <legend className="text-sm font-medium text-foreground">Meal plans</legend>
              <div className="flex flex-wrap gap-4">
                {MEAL_PLANS.map((plan) => (
                  <label key={plan} className="flex min-h-10 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-accent focus-visible:outline-2 focus-visible:outline-ring"
                      checked={field.value.includes(plan)}
                      onChange={(event) =>
                        field.onChange(
                          event.target.checked
                            ? [...field.value, plan]
                            : field.value.filter((item) => item !== plan),
                        )
                      }
                    />
                    {MEAL_PLAN_LABELS[plan]}
                  </label>
                ))}
              </div>
              <FieldError id="hotel-meal-plans-error" message={errors.mealPlans} />
            </fieldset>
          )}
        />
      </FormSection>

      <FormSection
        title="Internal notes"
        note="For the team only. Never shown when picking a hotel for an itinerary."
      >
        <Field id="hotel-internal-notes" label="Internal notes" error={errors.internalNotes} wide>
          <Textarea
            id="hotel-internal-notes"
            rows={3}
            maxLength={2000}
            {...controlProps("hotel-internal-notes", errors.internalNotes, false)}
            {...register("internalNotes")}
          />
        </Field>
      </FormSection>

      {formError ? (
        <div role="alert" className="space-y-2 text-sm text-danger">
          <p>{formError}</p>
          {conflict && onReload ? (
            <Button type="button" variant="outline" size="sm" onClick={onReload}>
              Reload latest version
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={formState.isSubmitting}>
          {submitLabel}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
