import { useQueryClient } from "@tanstack/react-query";
import { AVAILABILITY_STATUSES, type RoomCategory } from "@ghar/contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { hotelRatesApi } from "../api/hotel-rates-api";
import { hotelRatesMutationMessage } from "../messages";
import { catalogKeys } from "../query-keys";
import { Field, controlProps } from "../shared/form-field";
import { serverErrorsByField } from "../shared/server-field-errors";
import {
  AVAILABILITY_FIELDS,
  AVAILABILITY_STATUS_LABELS,
  planAvailability,
  type AvailabilityErrors,
  type AvailabilityFormValues,
  type AvailabilityStatus,
} from "./availability-plan";

export interface AvailabilityFormDialogProps {
  hotelId: string;
  rooms: readonly RoomCategory[];
  defaultFrom: string;
  defaultTo: string;
  onClose: () => void;
  onSaved: () => void;
}

/** Add a period for the whole hotel or one room. The contract checks the dates and the 366-day limit. */
export function AvailabilityFormDialog({
  hotelId,
  rooms,
  defaultFrom,
  defaultTo,
  onClose,
  onSaved,
}: AvailabilityFormDialogProps) {
  const queryClient = useQueryClient();
  const form = useForm<AvailabilityFormValues>({
    defaultValues: {
      roomCategoryId: "",
      dateFrom: defaultFrom,
      dateTo: defaultTo,
      status: "STOP_SALE",
      note: "",
    },
  });
  const { register, handleSubmit, formState } = form;
  const [errors, setErrors] = useState<AvailabilityErrors>({});
  const [formError, setFormError] = useState<string | undefined>();

  async function onSubmit(values: AvailabilityFormValues) {
    setFormError(undefined);
    const plan = planAvailability(values);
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
      await hotelRatesApi.availability.create(hotelId, plan.body);
      await queryClient.invalidateQueries({
        queryKey: catalogKeys.hotelRates.availabilityRoot(hotelId),
      });
      onSaved();
    } catch (error) {
      setErrors(serverErrorsByField(error, AVAILABILITY_FIELDS));
      setFormError(hotelRatesMutationMessage(error));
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
          <Field id="availability-target" label="Applies to" error={errors.roomCategoryId} wide>
            <Select
              id="availability-target"
              {...register("roomCategoryId")}
              {...controlProps("availability-target", errors.roomCategoryId, false)}
            >
              <option value="">Whole hotel</option>
              {rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="availability-date-from" label="First date" required error={errors.dateFrom}>
            <Input
              id="availability-date-from"
              type="date"
              {...register("dateFrom")}
              {...controlProps("availability-date-from", errors.dateFrom, false)}
            />
          </Field>
          <Field
            id="availability-date-to"
            label="Last date (inclusive)"
            required
            error={errors.dateTo}
          >
            <Input
              id="availability-date-to"
              type="date"
              {...register("dateTo")}
              {...controlProps("availability-date-to", errors.dateTo, false)}
            />
          </Field>
          <Field id="availability-status" label="Status" required error={errors.status} wide>
            <Select
              id="availability-status"
              {...register("status")}
              {...controlProps("availability-status", errors.status, false)}
            >
              {AVAILABILITY_STATUSES.map((status: AvailabilityStatus) => (
                <option key={status} value={status}>
                  {AVAILABILITY_STATUS_LABELS[status]}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="availability-note" label="Note" error={errors.note} wide>
            <Textarea
              id="availability-note"
              rows={2}
              {...register("note")}
              {...controlProps("availability-note", errors.note, false)}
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
            {formState.isSubmitting ? "Saving..." : "Add period"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
