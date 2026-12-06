import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  updateCustomerRequestSchema,
  zodIssuesToFieldErrors,
  type CustomerDetail,
  type UpdateCustomerRequest,
} from "@ghar/contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/errors";
import { customersApi } from "../api/customers-api";
import { customerMutationMessage, VERSION_CONFLICT_MESSAGE } from "../messages";
import { customerKeys } from "../query-keys";
import { CustomerFormFields } from "../forms/customer-form-fields";
import { applyFieldIssues } from "../forms/form-field-errors";
import {
  buildUpdatePayload,
  formValuesFromCustomer,
  hasChanges,
  type CustomerFormValues,
} from "../forms/customer-form-values";

/**
 * Edit with optimistic concurrency. Sends only changed fields and expectedVersion. A 409 VERSION_CONFLICT
 * is shown with "Reload latest"; nothing is overwritten. The parent keys this form by the version, so a
 * reload remounts it with the server's values.
 */
export function CustomerEditForm({
  customer,
  onDone,
  onCancel,
}: {
  customer: CustomerDetail;
  onDone: () => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const form = useForm<CustomerFormValues>({ defaultValues: formValuesFromCustomer(customer) });
  const [formError, setFormError] = useState<string | undefined>();
  const [conflict, setConflict] = useState(false);
  const save = useMutation({
    mutationFn: (body: UpdateCustomerRequest) => customersApi.update(customer.id, body),
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined);
    setConflict(false);
    const body = buildUpdatePayload(values, customer);
    if (!hasChanges(body)) {
      setFormError("No changes to save.");
      return;
    }
    const parsed = updateCustomerRequestSchema.safeParse(body);
    if (!parsed.success) {
      setFormError(applyFieldIssues(zodIssuesToFieldErrors(parsed.error), form.setError)[0]);
      return;
    }
    try {
      const updated = await save.mutateAsync(parsed.data);
      queryClient.setQueryData(customerKeys.detail(customer.id), updated);
      void queryClient.invalidateQueries({ queryKey: customerKeys.lists });
      onDone();
    } catch (error) {
      if (error instanceof ApiError && error.code === "VERSION_CONFLICT") {
        setConflict(true);
      } else if (error instanceof ApiError && error.fieldErrors.length > 0) {
        setFormError(applyFieldIssues(error.fieldErrors, form.setError)[0]);
      } else {
        setFormError(customerMutationMessage(error));
      }
    }
  });

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-6">
      <h2 className="text-lg font-semibold text-foreground">Edit customer</h2>
      {conflict ? (
        <div
          role="alert"
          className="space-y-3 rounded-md border border-danger bg-red-50 p-4 text-sm"
        >
          <p className="font-medium text-danger">{VERSION_CONFLICT_MESSAGE}</p>
          <p>
            Reloading shows the latest details and replaces the fields here, so your unsaved changes
            will be lost.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              void queryClient.invalidateQueries({ queryKey: customerKeys.detail(customer.id) })
            }
          >
            Reload latest
          </Button>
        </div>
      ) : null}
      <CustomerFormFields form={form} />
      {formError ? (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving..." : "Save changes"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
