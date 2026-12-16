import { VEHICLE_AVAILABILITY_STATUSES } from "@ghar/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { transportRatesApi } from "../api/transport-rates-api";
import { transportRatesMutationMessage } from "../messages";
import { catalogKeys } from "../query-keys";
import { Field, controlProps } from "../shared/form-field";
import {
  VEHICLE_AVAILABILITY_LABELS,
  planVehicleAvailability,
  type AvailabilityErrors,
  type AvailabilityFormValues,
} from "./availability-plan";

export interface AvailabilityFormDialogProps {
  vehicleId: string;
  defaultFrom: string;
  defaultTo: string;
  onClose: () => void;
  onSaved: () => void;
}

/** Add a period for one vehicle. The contract checks the dates and the 366-day limit. */
export function AvailabilityFormDialog({
  vehicleId,
  defaultFrom,
  defaultTo,
  onClose,
  onSaved,
}: AvailabilityFormDialogProps) {
  const queryClient = useQueryClient();
  const form = useForm<AvailabilityFormValues>({
    defaultValues: { dateFrom: defaultFrom, dateTo: defaultTo, status: "UNAVAILABLE", note: "" },
  });
  const { register, handleSubmit, formState } = form;
  const [errors, setErrors] = useState<AvailabilityErrors>({});
  const [formError, setFormError] = useState<string | undefined>();

  async function onSubmit(values: AvailabilityFormValues) {
    setFormError(undefined);
    const plan = planVehicleAvailability(values);
    if (!plan.ok) {
      setErrors(plan.errors);
      setFormError(
        plan.message ??
          (Object.keys(plan.errors).length > 0 ? "Check the highlighted fields." : undefined),
      );
      return;
    }
    setErrors({});
    try {
      await transportRatesApi.availability.create(vehicleId, plan.body);
      await queryClient.invalidateQueries({
        queryKey: catalogKeys.vehicleRates.availabilityRoot(vehicleId),
      });
      onSaved();
    } catch (error) {
      setFormError(transportRatesMutationMessage(error));
    }
  }

  return (
    <Dialog open onClose={onClose} title="Add availability period" size="lg">
      <form
        onSubmit={(event) => void handleSubmit(onSubmit)(event)}
        noValidate
        className="space-y-4"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="vehicle-availability-date-from"
            label="First date"
            required
            error={errors.dateFrom}
          >
            <Input
              id="vehicle-availability-date-from"
              type="date"
              {...register("dateFrom")}
              {...controlProps("vehicle-availability-date-from", errors.dateFrom, false)}
            />
          </Field>
          <Field
            id="vehicle-availability-date-to"
            label="Last date (inclusive)"
            required
            error={errors.dateTo}
          >
            <Input
              id="vehicle-availability-date-to"
              type="date"
              {...register("dateTo")}
              {...controlProps("vehicle-availability-date-to", errors.dateTo, false)}
            />
          </Field>
          <Field
            id="vehicle-availability-status"
            label="Status"
            required
            error={errors.status}
            wide
          >
            <Select
              id="vehicle-availability-status"
              {...register("status")}
              {...controlProps("vehicle-availability-status", errors.status, false)}
            >
              {VEHICLE_AVAILABILITY_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {VEHICLE_AVAILABILITY_LABELS[status]}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="vehicle-availability-note" label="Note" error={errors.note} wide>
            <Textarea
              id="vehicle-availability-note"
              rows={2}
              maxLength={500}
              {...register("note")}
              {...controlProps("vehicle-availability-note", errors.note, false)}
            />
          </Field>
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
          <Button type="submit" disabled={formState.isSubmitting}>
            {formState.isSubmitting ? "Saving..." : "Save period"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
