import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createCustomerRequestSchema,
  hasPermission,
  permissionKey,
  type CreateCustomerRequest,
  type OwnerCandidate,
  zodIssuesToFieldErrors,
} from "@ghar/contracts";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { ApiError } from "@/lib/api/errors";
import { customersApi } from "../api/customers-api";
import { OwnerCandidatePicker } from "../components/owner-candidate-picker";
import { useCustomerLookup } from "../hooks/use-customer-lookup";
import { INVALID_OWNER_MESSAGE } from "../detail/transfer-owner-dialog";
import { PhoneLookupPanel } from "../lookup/phone-lookup-panel";
import { customerMutationMessage } from "../messages";
import { customerKeys } from "../query-keys";
import { CustomerFormFields } from "./customer-form-fields";
import {
  buildCreatePayload,
  emptyCustomerFormValues,
  type CustomerFormValues,
} from "./customer-form-values";
import { applyFieldIssues } from "./form-field-errors";

/**
 * Create a customer. Lookup runs as the number is typed; a number that already belongs to a customer
 * blocks the save (the API would answer 409 anyway). The owner picker appears only with customers.assign.
 */
export function CreateCustomerPage() {
  const user = useAuthenticatedUser();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const form = useForm<CustomerFormValues>({ defaultValues: emptyCustomerFormValues() });
  /** The default owner is the caller: nothing is sent unless someone else is picked (D-064). */
  const [owner, setOwner] = useState<OwnerCandidate | undefined>();
  const [ownerError, setOwnerError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | undefined>();
  const [duplicateId, setDuplicateId] = useState<string | undefined>();

  const phone = useWatch({ control: form.control, name: "phone" });
  const lookup = useCustomerLookup(phone);
  const lookupBlocks =
    lookup.current && lookup.query.data !== undefined && lookup.query.data.result !== "NOT_FOUND";
  const canPickOwner = hasPermission(user, permissionKey("customers", "assign"));

  const create = useMutation({
    mutationFn: (body: CreateCustomerRequest) => customersApi.create(body),
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined);
    setDuplicateId(undefined);
    if (values.displayName.trim() === "" || values.phone.trim() === "") {
      if (values.displayName.trim() === "")
        form.setError("displayName", { type: "required", message: "Enter the customer's name." });
      if (values.phone.trim() === "")
        form.setError("phone", { type: "required", message: "Enter a phone number." });
      return;
    }
    const parsed = createCustomerRequestSchema.safeParse(
      buildCreatePayload({ ...values, ownerEmployeeId: owner?.employeeId ?? "" }),
    );
    if (!parsed.success) {
      setFormError(applyFieldIssues(zodIssuesToFieldErrors(parsed.error), form.setError)[0]);
      return;
    }
    try {
      const customer = await create.mutateAsync(parsed.data);
      queryClient.setQueryData(customerKeys.detail(customer.id), customer);
      void queryClient.invalidateQueries({ queryKey: customerKeys.all });
      void navigate(`/sales/customers/${customer.id}`);
    } catch (error) {
      handleCreateError(error);
    }
  });

  function handleCreateError(error: unknown) {
    if (error instanceof ApiError && error.fieldErrors.some((f) => f.code === "invalid_owner")) {
      // The picked owner became ineligible: clear the pick, show the message next to the picker, reload the list.
      const issue = error.fieldErrors.find((f) => f.code === "invalid_owner");
      setOwner(undefined);
      setOwnerError(issue?.message ?? INVALID_OWNER_MESSAGE);
      void queryClient.invalidateQueries({ queryKey: ["customers", "candidates", "owner"] });
      const others = error.fieldErrors.filter((f) => f.code !== "invalid_owner");
      if (others.length > 0) setFormError(applyFieldIssues(others, form.setError)[0]);
      return;
    }
    if (error instanceof ApiError && error.code === "DUPLICATE_RECORD") {
      // Field errors sit on the right phone field; the link appears only when the server says we may see it.
      // The number's own field carries the server message; the form-level text is only for unmatched paths.
      const unmatched = applyFieldIssues(error.fieldErrors, form.setError);
      setDuplicateId(error.existingId);
      setFormError(unmatched[0]);
      return;
    }
    if (error instanceof ApiError && error.fieldErrors.length > 0) {
      setFormError(applyFieldIssues(error.fieldErrors, form.setError)[0]);
      return;
    }
    setFormError(customerMutationMessage(error));
  }

  return (
    <section className="max-w-3xl space-y-6" aria-labelledby="new-customer-heading">
      <Link to="/sales/customers" className="text-sm text-accent hover:underline">
        ← Back to customers
      </Link>
      <h1 id="new-customer-heading" className="text-2xl font-semibold text-foreground">
        New customer
      </h1>
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-6">
        <CustomerFormFields
          form={form}
          phoneSlot={
            lookup.current && lookup.e164 !== null ? (
              <PhoneLookupPanel phoneE164={lookup.e164} lookup={lookup.query} />
            ) : null
          }
          ownerSlot={
            canPickOwner ? (
              <OwnerCandidatePicker
                label="Owner (optional, defaults to you)"
                value={owner}
                onChange={(next) => {
                  setOwner(next);
                  setOwnerError(undefined);
                }}
                error={ownerError}
                load={(q, page, signal) => customersApi.ownerCandidates(q, page, signal)}
                queryKeyFor={(q) => customerKeys.ownerCandidates(q)}
              />
            ) : null
          }
        />
        {formError || duplicateId ? (
          <div role="alert" className="space-y-2 text-sm text-danger">
            {formError ? <p>{formError}</p> : null}
            {duplicateId ? (
              <Link
                to={`/sales/customers/${duplicateId}`}
                className="font-medium text-accent underline-offset-2 hover:underline"
              >
                Open the existing customer
              </Link>
            ) : null}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={create.isPending || lookupBlocks}>
            {create.isPending ? "Saving..." : "Create customer"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => void navigate("/sales/customers")}>
            Cancel
          </Button>
          {lookupBlocks ? (
            <p className="text-sm text-muted-foreground">
              This number already belongs to a customer, so it cannot be saved again.
            </p>
          ) : null}
        </div>
      </form>
    </section>
  );
}
