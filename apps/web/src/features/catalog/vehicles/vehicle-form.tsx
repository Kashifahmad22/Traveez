import { useQueryClient } from "@tanstack/react-query";
import type { VehicleDetail } from "@ghar/contracts";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/errors";
import { vehiclesApi } from "../api/catalog-api";
import { VEHICLE_TYPE_LABELS } from "../labels";
import { catalogMutationMessage } from "../messages";
import { catalogKeys } from "../query-keys";
import { Field, FormSection, TextField, controlProps } from "../shared/form-field";
import {
  errorsByField,
  formLevelMessage,
  issuesFromApi,
  type FormIssue,
} from "../shared/form-issues";
import { SupplierPicker } from "../shared/supplier-picker";
import {
  VEHICLE_FORM_FIELDS,
  VEHICLE_TYPE_OPTIONS,
  emptyVehicleFormValues,
  planVehicleCreate,
  planVehicleUpdate,
  vehicleFormValues,
  type VehicleFormField,
  type VehicleFormValues,
} from "./vehicle-form-values";

export interface VehicleFormProps {
  /** Present in edit mode. The form plans its save against this record and its version. */
  vehicle?: VehicleDetail;
  onSaved: (vehicle: VehicleDetail) => void;
  onCancel: () => void;
  /** Reloads the record after a version conflict; the parent remounts the form with the new values. */
  onReload?: () => void;
}

type Errors = Partial<Record<VehicleFormField, string>>;

/** Create and edit a vehicle (ENG-1). Plans come from vehicle-form-values; server errors land on fields. */
export function VehicleForm({ vehicle, onSaved, onCancel, onReload }: VehicleFormProps) {
  const queryClient = useQueryClient();
  // The record the form opened with: its version guards the save, even if a later refetch changes props.
  const [baseline] = useState(vehicle);
  const form = useForm<VehicleFormValues>({
    defaultValues: baseline ? vehicleFormValues(baseline) : emptyVehicleFormValues(),
  });
  const { control, register, handleSubmit, formState } = form;
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | undefined>();
  const [conflict, setConflict] = useState(false);

  function applyIssues(issues: readonly FormIssue<VehicleFormField>[]) {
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
      const issues = issuesFromApi(error.fieldErrors, VEHICLE_FORM_FIELDS);
      applyIssues(issues);
      return;
    }
    if (baseline && error instanceof ApiError && error.status === 422) {
      void queryClient.invalidateQueries({ queryKey: catalogKeys.vehicles.detail(baseline.id) });
    }
    setFormError(catalogMutationMessage(error));
  }

  const onSubmit = handleSubmit(async (values) => {
    setFormError(undefined);
    setErrors({});
    setConflict(false);
    const plan = baseline ? planVehicleUpdate(values, baseline) : planVehicleCreate(values);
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
          ? await vehiclesApi.create(plan.body)
          : await vehiclesApi.update(baseline?.id ?? "", plan.body);
      queryClient.setQueryData(catalogKeys.vehicles.detail(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: catalogKeys.vehicles.lists });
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
      : "Create vehicle";

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      aria-label={editing ? "Edit vehicle" : "New vehicle"}
      className="space-y-6"
    >
      <FormSection title="Vehicle">
        <Controller
          control={control}
          name="supplierId"
          render={({ field }) => (
            <div className="sm:col-span-2">
              <SupplierPicker
                id="vehicle-supplier-picker"
                label="Transport vendor"
                family="transport"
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
                hint="Only active transport vendors you can see are listed."
              />
            </div>
          )}
        />
        <TextField
          id="vehicle-name"
          label="Vehicle name"
          error={errors.name}
          required
          register={register("name")}
          placeholder="e.g. Toyota Innova Crysta"
          maxLength={200}
          wide
        />
        <Field id="vehicle-type" label="Vehicle type" error={errors.vehicleType} required>
          <Select
            id="vehicle-type"
            required
            {...controlProps("vehicle-type", errors.vehicleType, false)}
            {...register("vehicleType")}
          >
            <option value="">Choose a type</option>
            {VEHICLE_TYPE_OPTIONS.map((type) => (
              <option key={type} value={type}>
                {VEHICLE_TYPE_LABELS[type]}
              </option>
            ))}
          </Select>
        </Field>
        <TextField
          id="vehicle-seats"
          label="Seats"
          error={errors.seats}
          required
          hint="Between 1 and 60."
          register={register("seats")}
          inputMode="numeric"
          maxLength={2}
        />
        <TextField
          id="vehicle-luggage"
          label="Luggage capacity"
          error={errors.luggageCapacity}
          hint="Number of bags. Optional."
          register={register("luggageCapacity")}
          inputMode="numeric"
          maxLength={2}
        />
        <Field id="vehicle-ac" label="Air conditioned" error={errors.airConditioned}>
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input
              id="vehicle-ac"
              type="checkbox"
              className="h-4 w-4 accent-accent focus-visible:outline-2 focus-visible:outline-ring"
              {...register("airConditioned")}
            />
            Has air conditioning
          </label>
        </Field>
      </FormSection>

      <FormSection title="Operation">
        <TextField
          id="vehicle-base-city"
          label="Base city"
          error={errors.baseCity}
          required
          register={register("baseCity")}
          maxLength={100}
        />
        <Field
          id="vehicle-operating-cities"
          label="Operating cities"
          error={errors.operatingCities}
          hint="Separate with commas. Up to 20."
          wide
        >
          <Textarea
            id="vehicle-operating-cities"
            rows={2}
            {...controlProps("vehicle-operating-cities", errors.operatingCities, true)}
            {...register("operatingCities")}
          />
        </Field>
        <Field
          id="vehicle-description"
          label="Description"
          error={errors.description}
          hint="Shown to sales staff when they pick the vehicle for an itinerary."
          wide
        >
          <Textarea
            id="vehicle-description"
            rows={3}
            maxLength={2000}
            {...controlProps("vehicle-description", errors.description, true)}
            {...register("description")}
          />
        </Field>
      </FormSection>

      <FormSection
        title="Operational details"
        note="For the team only. Never shown when picking a vehicle for an itinerary."
      >
        <TextField
          id="vehicle-registration"
          label="Registration number"
          error={errors.registrationNumber}
          register={register("registrationNumber")}
          maxLength={20}
        />
        <Field id="vehicle-internal-notes" label="Internal notes" error={errors.internalNotes} wide>
          <Textarea
            id="vehicle-internal-notes"
            rows={3}
            maxLength={2000}
            {...controlProps("vehicle-internal-notes", errors.internalNotes, false)}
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
