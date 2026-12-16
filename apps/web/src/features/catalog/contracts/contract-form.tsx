import { useQueryClient } from "@tanstack/react-query";
import type { HotelContract } from "@ghar/contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { hotelRatesApi } from "../api/hotel-rates-api";
import { hotelRatesMutationMessage } from "../messages";
import { catalogKeys } from "../query-keys";
import { Field, controlProps } from "../shared/form-field";
import { serverErrorsByField } from "../shared/server-field-errors";
import {
  CONTRACT_FIELDS,
  contractValues,
  emptyContractValues,
  planContractCreate,
  planContractUpdate,
  type ContractErrors,
  type ContractFormValues,
} from "./contract-plan";

export interface ContractFormDialogProps {
  hotelId: string;
  /** Present to edit; absent to add a contract. */
  contract?: HotelContract;
  defaultFrom: string;
  defaultTo: string;
  onClose: () => void;
  onSaved: () => void;
}

/** Add or edit a supplier contract: name, reference, dates and notes. No file is attached. */
export function ContractFormDialog({
  hotelId,
  contract,
  defaultFrom,
  defaultTo,
  onClose,
  onSaved,
}: ContractFormDialogProps) {
  const queryClient = useQueryClient();
  const form = useForm<ContractFormValues>({
    defaultValues: contract
      ? contractValues(contract)
      : emptyContractValues(defaultFrom, defaultTo),
  });
  const { register, handleSubmit, formState } = form;
  const [errors, setErrors] = useState<ContractErrors>({});
  const [formError, setFormError] = useState<string | undefined>();

  async function onSubmit(values: ContractFormValues) {
    setFormError(undefined);
    try {
      if (contract) {
        const plan = planContractUpdate(values, contract);
        if (!plan.ok) {
          setErrors(plan.errors);
          return setFormError(plan.message ?? "Check the highlighted fields.");
        }
        setErrors({});
        await hotelRatesApi.contracts.update(contract.id, plan.body);
      } else {
        const plan = planContractCreate(values);
        if (!plan.ok) {
          setErrors(plan.errors);
          return setFormError(plan.message ?? "Check the highlighted fields.");
        }
        setErrors({});
        await hotelRatesApi.contracts.create(hotelId, plan.body);
      }
      await queryClient.invalidateQueries({ queryKey: catalogKeys.hotelRates.contracts(hotelId) });
      await queryClient.invalidateQueries({ queryKey: catalogKeys.hotelRates.ratesRoot(hotelId) });
      onSaved();
    } catch (error) {
      setErrors(serverErrorsByField(error, CONTRACT_FIELDS));
      setFormError(hotelRatesMutationMessage(error));
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={contract ? `Edit ${contract.name}` : "Add contract"}
      size="lg"
    >
      <form
        onSubmit={(event) => void handleSubmit(onSubmit)(event)}
        noValidate
        className="space-y-4"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="contract-name" label="Contract name" required error={errors.name} wide>
            <Input
              id="contract-name"
              {...register("name")}
              {...controlProps("contract-name", errors.name, false)}
            />
          </Field>
          <Field id="contract-reference" label="Reference" error={errors.reference}>
            <Input
              id="contract-reference"
              {...register("reference")}
              {...controlProps("contract-reference", errors.reference, false)}
            />
          </Field>
          <Field id="contract-from" label="Valid from" required error={errors.validFrom}>
            <Input
              id="contract-from"
              type="date"
              {...register("validFrom")}
              {...controlProps("contract-from", errors.validFrom, false)}
            />
          </Field>
          <Field id="contract-to" label="Valid to (inclusive)" required error={errors.validTo}>
            <Input
              id="contract-to"
              type="date"
              {...register("validTo")}
              {...controlProps("contract-to", errors.validTo, false)}
            />
          </Field>
          <Field id="contract-notes" label="Notes" error={errors.notes} wide>
            <Textarea
              id="contract-notes"
              rows={3}
              {...register("notes")}
              {...controlProps("contract-notes", errors.notes, false)}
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
            {formState.isSubmitting ? "Saving..." : contract ? "Save contract" : "Add contract"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
