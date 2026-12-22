import { useQueryClient } from "@tanstack/react-query";
import {
  CURRENCY_CODES,
  MEAL_PLANS,
  type HotelContract,
  type HotelRate,
  type RoomCategory,
} from "@ghar/contracts";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatCalendarDate } from "@/lib/format-date";
import { hotelRatesApi } from "../api/hotel-rates-api";
import { MEAL_PLAN_LABELS } from "../labels";
import { hotelRatesMutationMessage } from "../messages";
import { catalogKeys } from "../query-keys";
import { addDays, todayIst } from "../shared/date-window";
import { Field, controlProps } from "../shared/form-field";
import { serverErrorsByField } from "../shared/server-field-errors";
import {
  DAY_SHORTCUTS,
  WEEKDAY_CHIPS,
  emptyRateValues,
  normaliseDays,
  RATE_FIELDS,
  planRate,
  planReviseReason,
  rateValues,
  type RateErrors,
  type RateFormValues,
} from "./rate-plan";

export type RateFormMode = { kind: "add" } | { kind: "revise"; row: HotelRate };

export interface RateFormDialogProps {
  hotelId: string;
  mode: RateFormMode;
  /** Rooms that can take a new rate (archived ones are left out by the caller). */
  rooms: readonly RoomCategory[];
  /** ACTIVE contracts only; a rate may be linked to one of them. */
  contracts: readonly HotelContract[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

/**
 * Add a rate or revise one. A revision starts from the row and needs a reason; the server creates a new ACTIVE
 * row and marks the old one SUPERSEDED. Days: tick the days, or use a shortcut. Blank optional amounts = not offered.
 */
export function RateFormDialog({
  hotelId,
  mode,
  rooms,
  contracts,
  onClose,
  onSaved,
}: RateFormDialogProps) {
  const queryClient = useQueryClient();
  const revising = mode.kind === "revise";
  const today = todayIst();
  const form = useForm<RateFormValues>({
    defaultValues:
      mode.kind === "revise"
        ? rateValues(mode.row)
        : emptyRateValues({ validFrom: today, validTo: addDays(today, 364) }),
  });
  const { control, register, handleSubmit, setValue, formState } = form;
  const days = useWatch({ control, name: "days" });
  const [errors, setErrors] = useState<RateErrors>({});
  const [formError, setFormError] = useState<string | undefined>();

  function setDays(next: readonly number[]) {
    setValue("days", normaliseDays(next), { shouldDirty: true });
  }
  function toggleDay(iso: number) {
    setDays(days.includes(iso) ? days.filter((d) => d !== iso) : [...days, iso]);
  }

  function fail(next: RateErrors, message?: string) {
    setErrors(next);
    setFormError(
      message ?? (Object.keys(next).length > 0 ? "Check the highlighted fields." : undefined),
    );
  }

  async function onSubmit(values: RateFormValues) {
    setFormError(undefined);
    const plan = planRate(values);
    if (!plan.ok) return fail(plan.errors, plan.message);
    let reason: string | undefined;
    if (mode.kind === "revise") {
      const checked = planReviseReason(values.reason);
      if (!checked.ok) return fail({ reason: checked.message });
      reason = checked.value;
    }
    setErrors({});
    try {
      if (mode.kind === "revise" && reason !== undefined) {
        await hotelRatesApi.rates.revise(mode.row.id, mode.row.version, reason, plan.body);
      } else {
        await hotelRatesApi.rates.create(hotelId, plan.body);
      }
      await queryClient.invalidateQueries({ queryKey: catalogKeys.hotelRates.ratesRoot(hotelId) });
      await queryClient.invalidateQueries({ queryKey: catalogKeys.hotelRates.rateHistoryRoot });
      onSaved(revising ? "Rate revised. The earlier rate is kept in its history." : "Rate added.");
    } catch (error) {
      setErrors(serverErrorsByField(error, RATE_FIELDS));
      setFormError(hotelRatesMutationMessage(error));
    }
  }

  const currency = useWatch({ control, name: "currency" });
  const amountHint = `Net per room per night, in ${currency}. Leave blank if not offered.`;

  return (
    <Dialog
      open
      onClose={onClose}
      title={revising ? `Revise rate for ${mode.row.roomCategory.name}` : "Add rate"}
      size="lg"
    >
      <form
        onSubmit={(event) => void handleSubmit(onSubmit)(event)}
        noValidate
        className="space-y-5"
      >
        {revising ? (
          <p className="text-sm text-muted-foreground">
            Saving creates a new active rate and marks this one superseded. Nothing is edited in
            place.
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="rate-room" label="Room category" required error={errors.roomCategoryId}>
            <Select
              id="rate-room"
              {...register("roomCategoryId")}
              disabled={revising}
              {...controlProps("rate-room", errors.roomCategoryId, false)}
            >
              <option value="">Choose a room</option>
              {rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="rate-meal" label="Meal plan" required error={errors.mealPlan}>
            <Select
              id="rate-meal"
              {...register("mealPlan")}
              {...controlProps("rate-meal", errors.mealPlan, false)}
            >
              {MEAL_PLANS.map((plan) => (
                <option key={plan} value={plan}>
                  {MEAL_PLAN_LABELS[plan]}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="rate-season" label="Season name" required error={errors.seasonName} wide>
            <Input
              id="rate-season"
              {...register("seasonName")}
              {...controlProps("rate-season", errors.seasonName, false)}
            />
          </Field>
          <Field id="rate-from" label="Valid from" required error={errors.validFrom}>
            <Input
              id="rate-from"
              type="date"
              {...register("validFrom")}
              {...controlProps("rate-from", errors.validFrom, false)}
            />
          </Field>
          <Field id="rate-to" label="Valid to (inclusive)" required error={errors.validTo}>
            <Input
              id="rate-to"
              type="date"
              {...register("validTo")}
              {...controlProps("rate-to", errors.validTo, false)}
            />
          </Field>
        </div>

        <fieldset
          className="space-y-2"
          aria-describedby={errors.days ? "rate-days-error" : undefined}
        >
          <legend className="text-sm font-medium text-foreground">Days of the week</legend>
          <div className="flex flex-wrap gap-2">
            {WEEKDAY_CHIPS.map((day) => {
              const on = days.includes(day.iso);
              return (
                <label
                  key={day.iso}
                  className={`min-w-14 cursor-pointer rounded-full border px-3 py-1.5 text-center text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring ${on ? "border-accent bg-accent text-accent-foreground" : "border-border bg-surface text-foreground"}`}
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={on}
                    onChange={() => toggleDay(day.iso)}
                    aria-label={day.long}
                  />
                  <span aria-hidden="true">{day.label}</span>
                </label>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setDays(DAY_SHORTCUTS.everyDay)}
            >
              Every day
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setDays(DAY_SHORTCUTS.weekdays)}
            >
              Weekdays
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setDays(DAY_SHORTCUTS.weekends)}
            >
              Weekends
            </Button>
          </div>
          <p
            id="rate-days-error"
            role={errors.days ? "alert" : undefined}
            className="text-sm text-danger"
          >
            {errors.days ?? ""}
          </p>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="rate-currency" label="Currency" required error={undefined}>
            <Select id="rate-currency" {...register("currency")}>
              {CURRENCY_CODES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex items-end">
            <label className="flex h-10 items-center gap-2 text-sm">
              <input type="checkbox" {...register("taxInclusive")} />
              Amounts already include GST
            </label>
          </div>
          <Field
            id="rate-single"
            label="Single occupancy"
            required
            error={errors.singleAmount}
            hint={amountHint}
          >
            <Input
              id="rate-single"
              inputMode="decimal"
              {...register("singleAmount")}
              {...controlProps("rate-single", errors.singleAmount, true)}
            />
          </Field>
          <Field
            id="rate-double"
            label="Double occupancy"
            required
            error={errors.doubleAmount}
            hint={amountHint}
          >
            <Input
              id="rate-double"
              inputMode="decimal"
              {...register("doubleAmount")}
              {...controlProps("rate-double", errors.doubleAmount, true)}
            />
          </Field>
          <Field id="rate-extra" label="Extra adult" error={errors.extraAdultAmount}>
            <Input
              id="rate-extra"
              inputMode="decimal"
              {...register("extraAdultAmount")}
              {...controlProps("rate-extra", errors.extraAdultAmount, false)}
            />
          </Field>
          <Field id="rate-child-bed" label="Child with bed" error={errors.childWithBedAmount}>
            <Input
              id="rate-child-bed"
              inputMode="decimal"
              {...register("childWithBedAmount")}
              {...controlProps("rate-child-bed", errors.childWithBedAmount, false)}
            />
          </Field>
          <Field id="rate-child-nobed" label="Child without bed" error={errors.childNoBedAmount}>
            <Input
              id="rate-child-nobed"
              inputMode="decimal"
              {...register("childNoBedAmount")}
              {...controlProps("rate-child-nobed", errors.childNoBedAmount, false)}
            />
          </Field>
          <Field id="rate-contract" label="Contract" error={errors.contractId}>
            <Select
              id="rate-contract"
              {...register("contractId")}
              {...controlProps("rate-contract", errors.contractId, false)}
            >
              <option value="">Not linked to a contract</option>
              {contracts.map((contract) => (
                <option key={contract.id} value={contract.id}>
                  {contract.name} ({formatCalendarDate(contract.validFrom)} to{" "}
                  {formatCalendarDate(contract.validTo)})
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {revising ? (
          <Field
            id="rate-reason"
            label="Reason for the change"
            required
            error={errors.reason}
            hint="5 to 500 characters."
          >
            <Textarea
              id="rate-reason"
              rows={2}
              maxLength={500}
              {...register("reason")}
              {...controlProps("rate-reason", errors.reason, true)}
            />
          </Field>
        ) : null}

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
            {formState.isSubmitting ? "Saving..." : revising ? "Save revision" : "Add rate"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
