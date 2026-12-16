import { useQueryClient } from "@tanstack/react-query";
import { CURRENCY_CODES, TRANSPORT_RATE_BASES, type TransportRate } from "@ghar/contracts";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { addDays, todayIst } from "../shared/date-window";
import { Field, controlProps } from "../shared/form-field";
import { transportRatesApi } from "../api/transport-rates-api";
import { transportRatesMutationMessage } from "../messages";
import { catalogKeys } from "../query-keys";
import { ChargeRows } from "./charge-rows";
import { WEEKDAY_CHIPS } from "../rates/rate-plan";
import {
  BASIS_LABELS,
  amountHint,
  basisShape,
  emptyRateValues,
  normaliseDays,
  planReviseReason,
  planTransportRate,
  rateValues,
  WEEKDAY_SHORTCUTS,
  type RateErrors,
  type RateFormValues,
} from "./rate-plan";

export type RateFormMode = { kind: "add" } | { kind: "revise"; row: TransportRate };

export interface RateFormDialogProps {
  vehicleId: string;
  mode: RateFormMode;
  onClose: () => void;
  onSaved: (message: string) => void;
}

/**
 * Add a transport rate, or revise one. A revision starts from the row and needs a reason; the server creates a
 * new ACTIVE row and marks the old one SUPERSEDED. Only the fields the basis uses are shown and sent.
 */
export function RateFormDialog({ vehicleId, mode, onClose, onSaved }: RateFormDialogProps) {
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
  const basis = useWatch({ control, name: "basis" });
  const currency = useWatch({ control, name: "currency" });
  const days = useWatch({ control, name: "days" });
  const shape = basisShape(basis);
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
    const plan = planTransportRate(values);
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
        await transportRatesApi.rates.revise(mode.row.id, mode.row.version, reason, plan.body);
      } else {
        await transportRatesApi.rates.create(vehicleId, plan.body);
      }
      await queryClient.invalidateQueries({
        queryKey: catalogKeys.vehicleRates.ratesRoot(vehicleId),
      });
      await queryClient.invalidateQueries({ queryKey: catalogKeys.vehicleRates.rateHistoryRoot });
      onSaved(revising ? "Rate revised. The earlier rate is kept in its history." : "Rate added.");
    } catch (error) {
      setFormError(transportRatesMutationMessage(error));
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={revising ? `Revise rate for ${mode.row.name}` : "Add rate"}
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
          <Field id="transport-rate-basis" label="Basis" required error={errors.basis}>
            <Select
              id="transport-rate-basis"
              {...register("basis")}
              {...controlProps("transport-rate-basis", errors.basis, false)}
            >
              {TRANSPORT_RATE_BASES.map((value) => (
                <option key={value} value={value}>
                  {BASIS_LABELS[value]}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="transport-rate-name" label="Name" required error={errors.name}>
            <Input
              id="transport-rate-name"
              maxLength={80}
              {...register("name")}
              {...controlProps("transport-rate-name", errors.name, false)}
            />
          </Field>
          {shape.route !== "none" ? (
            <>
              <Field
                id="transport-rate-from"
                label="From"
                required={shape.route === "required"}
                error={errors.routeFrom}
              >
                <Input
                  id="transport-rate-from"
                  maxLength={120}
                  {...register("routeFrom")}
                  {...controlProps("transport-rate-from", errors.routeFrom, false)}
                />
              </Field>
              <Field
                id="transport-rate-to"
                label="To"
                required={shape.route === "required"}
                error={errors.routeTo}
              >
                <Input
                  id="transport-rate-to"
                  maxLength={120}
                  {...register("routeTo")}
                  {...controlProps("transport-rate-to", errors.routeTo, false)}
                />
              </Field>
            </>
          ) : null}
          <Field
            id="transport-rate-valid-from"
            label="Valid from"
            required
            error={errors.validFrom}
          >
            <Input
              id="transport-rate-valid-from"
              type="date"
              {...register("validFrom")}
              {...controlProps("transport-rate-valid-from", errors.validFrom, false)}
            />
          </Field>
          <Field
            id="transport-rate-valid-to"
            label="Valid to (inclusive)"
            required
            error={errors.validTo}
          >
            <Input
              id="transport-rate-valid-to"
              type="date"
              {...register("validTo")}
              {...controlProps("transport-rate-valid-to", errors.validTo, false)}
            />
          </Field>
        </div>

        <fieldset
          className="space-y-2"
          aria-describedby={errors.days ? "transport-rate-days-error" : undefined}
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
              onClick={() => setDays(WEEKDAY_SHORTCUTS.everyDay)}
            >
              Every day
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setDays(WEEKDAY_SHORTCUTS.weekdays)}
            >
              Weekdays
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setDays(WEEKDAY_SHORTCUTS.weekends)}
            >
              Weekends
            </Button>
          </div>
          <p
            id="transport-rate-days-error"
            role={errors.days ? "alert" : undefined}
            className="text-sm text-danger"
          >
            {errors.days ?? ""}
          </p>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="transport-rate-currency" label="Currency" required error={undefined}>
            <Select id="transport-rate-currency" {...register("currency")}>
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
              Amounts include the vendor's GST
            </label>
          </div>
          <Field
            id="transport-rate-amount"
            label="Amount"
            required
            error={errors.amount}
            hint={amountHint(basis, currency)}
          >
            <Input
              id="transport-rate-amount"
              inputMode="decimal"
              {...register("amount")}
              {...controlProps("transport-rate-amount", errors.amount, true)}
            />
          </Field>
          {shape.includedKm ? (
            <Field
              id="transport-rate-included-km"
              label="Km included"
              error={errors.includedKm}
              hint={
                basis === "PACKAGE"
                  ? "Km included in the whole package. Blank if none."
                  : "Km included each day. Blank if none."
              }
            >
              <Input
                id="transport-rate-included-km"
                inputMode="numeric"
                {...register("includedKm")}
                {...controlProps("transport-rate-included-km", errors.includedKm, true)}
              />
            </Field>
          ) : null}
          {shape.extraKmPrice ? (
            <Field
              id="transport-rate-extra-km"
              label="Extra km price"
              error={errors.extraKmPrice}
              hint={`Per extra km, in ${currency}. Blank if not offered.`}
            >
              <Input
                id="transport-rate-extra-km"
                inputMode="decimal"
                {...register("extraKmPrice")}
                {...controlProps("transport-rate-extra-km", errors.extraKmPrice, true)}
              />
            </Field>
          ) : null}
          {shape.minKmPerDay ? (
            <Field
              id="transport-rate-min-km"
              label="Minimum km per day"
              error={errors.minKmPerDay}
              hint="Km billed each day even if fewer are driven. Blank if none."
            >
              <Input
                id="transport-rate-min-km"
                inputMode="numeric"
                {...register("minKmPerDay")}
                {...controlProps("transport-rate-min-km", errors.minKmPerDay, true)}
              />
            </Field>
          ) : null}
        </div>

        <ChargeRows form={form} currency={currency} errors={errors} />

        {revising ? (
          <Field
            id="transport-rate-reason"
            label="Reason for the change"
            required
            error={errors.reason}
            hint="5 to 500 characters."
          >
            <Textarea
              id="transport-rate-reason"
              rows={2}
              maxLength={500}
              {...register("reason")}
              {...controlProps("transport-rate-reason", errors.reason, true)}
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
            {formState.isSubmitting ? "Saving..." : revising ? "Save revision" : "Save rate"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
