import { useQueryClient } from "@tanstack/react-query";
import { BED_TYPES, type RoomCategory } from "@ghar/contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { hotelRatesApi } from "../api/hotel-rates-api";
import { catalogKeys } from "../query-keys";
import { hotelRatesMutationMessage } from "../messages";
import { Field, controlProps } from "../shared/form-field";
import { serverErrorsByField } from "../shared/server-field-errors";
import {
  planRoomCreate,
  planRoomUpdate,
  emptyRoomValues,
  roomValues,
  type RoomErrors,
  type RoomFormValues,
  ROOM_FIELDS,
} from "./room-plan";

export const BED_TYPE_LABELS: Record<(typeof BED_TYPES)[number], string> = {
  KING: "King",
  QUEEN: "Queen",
  DOUBLE: "Double",
  TWIN: "Twin",
  SINGLE: "Single",
  BUNK: "Bunk",
  OTHER: "Other",
};

export interface RoomFormDialogProps {
  hotelId: string;
  /** Present to edit; absent to add a room category. */
  room?: RoomCategory;
  onClose: () => void;
  onSaved: (message: string) => void;
}

/** Add or edit a room category. Occupancy problems show on the maximum-occupancy field, with the contract's copy. */
export function RoomFormDialog({ hotelId, room, onClose, onSaved }: RoomFormDialogProps) {
  const queryClient = useQueryClient();
  const form = useForm<RoomFormValues>({
    defaultValues: room ? roomValues(room) : emptyRoomValues(),
  });
  const { register, handleSubmit, formState } = form;
  const [errors, setErrors] = useState<RoomErrors>({});
  const [formError, setFormError] = useState<string | undefined>();

  function showPlanProblem(errors: RoomErrors, message: string | undefined) {
    setErrors(errors);
    setFormError(
      message ?? (Object.keys(errors).length > 0 ? "Check the highlighted fields." : undefined),
    );
  }

  async function onSubmit(values: RoomFormValues) {
    setFormError(undefined);
    try {
      if (room) {
        const plan = planRoomUpdate(values, room);
        if (!plan.ok) return showPlanProblem(plan.errors, plan.message);
        setErrors({});
        await hotelRatesApi.rooms.update(room.id, plan.body);
      } else {
        const plan = planRoomCreate(values);
        if (!plan.ok) return showPlanProblem(plan.errors, plan.message);
        setErrors({});
        await hotelRatesApi.rooms.create(hotelId, plan.body);
      }
      await queryClient.invalidateQueries({ queryKey: catalogKeys.hotelRates.roomsRoot(hotelId) });
      await queryClient.invalidateQueries({ queryKey: catalogKeys.hotelRates.ratesRoot(hotelId) });
      onSaved(room ? "Room category saved." : "Room category added.");
    } catch (error) {
      setErrors(serverErrorsByField(error, ROOM_FIELDS));
      setFormError(hotelRatesMutationMessage(error));
    }
  }

  const title = room ? `Edit ${room.name}` : "Add room category";
  return (
    <Dialog open onClose={onClose} title={title} size="lg">
      <form
        onSubmit={(event) => void handleSubmit(onSubmit)(event)}
        noValidate
        className="space-y-4"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="room-name" label="Name" required error={errors.name}>
            <Input
              id="room-name"
              {...register("name")}
              {...controlProps("room-name", errors.name, false)}
            />
          </Field>
          <Field id="room-bed" label="Bed type" error={errors.bedType}>
            <Select
              id="room-bed"
              {...register("bedType")}
              {...controlProps("room-bed", errors.bedType, false)}
            >
              <option value="">Not set</option>
              {BED_TYPES.map((bed) => (
                <option key={bed} value={bed}>
                  {BED_TYPE_LABELS[bed]}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="room-adults" label="Max adults" required error={errors.maxAdults}>
            <Input
              id="room-adults"
              inputMode="numeric"
              {...register("maxAdults")}
              {...controlProps("room-adults", errors.maxAdults, false)}
            />
          </Field>
          <Field id="room-children" label="Max children" required error={errors.maxChildren}>
            <Input
              id="room-children"
              inputMode="numeric"
              {...register("maxChildren")}
              {...controlProps("room-children", errors.maxChildren, false)}
            />
          </Field>
          <Field
            id="room-occupancy"
            label="Max occupancy (adults and children)"
            required
            hint="At least the max adults, and at most max adults plus max children."
            error={errors.maxOccupancy}
            wide
          >
            <Input
              id="room-occupancy"
              inputMode="numeric"
              {...register("maxOccupancy")}
              {...controlProps("room-occupancy", errors.maxOccupancy, true)}
            />
          </Field>
          <Field id="room-description" label="Description" error={errors.description} wide>
            <Textarea
              id="room-description"
              rows={3}
              {...register("description")}
              {...controlProps("room-description", errors.description, false)}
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
            {formState.isSubmitting
              ? "Saving..."
              : room
                ? "Save room category"
                : "Add room category"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
