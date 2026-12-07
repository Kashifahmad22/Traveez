import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  transferCustomerOwnerRequestSchema,
  type CustomerDetail,
  type OwnerCandidate,
} from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/errors";
import { customersApi } from "../api/customers-api";
import { OwnerCandidatePicker } from "../components/owner-candidate-picker";
import { customerMutationMessage } from "../messages";
import { customerKeys } from "../query-keys";

interface Errors {
  employee?: string | undefined;
  reason?: string | undefined;
}

export const INVALID_OWNER_MESSAGE =
  "This employee can no longer be the owner. Choose someone else.";

/**
 * Owner transfer (D-050, D-067). The eligible employees come from the server for this customer, so no
 * employees.view is needed. The server re-checks every rule at submit; `invalid_owner` clears the choice
 * and refreshes the list.
 */
export function TransferOwnerDialog({
  customer,
  open,
  onClose,
  onTransferred,
}: {
  customer: CustomerDetail;
  open: boolean;
  onClose: () => void;
  onTransferred: (updated: CustomerDetail) => void;
}) {
  const reasonId = useId();
  const queryClient = useQueryClient();
  const [employee, setEmployee] = useState<OwnerCandidate | undefined>();
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [submitError, setSubmitError] = useState<string | undefined>();
  const transfer = useMutation({
    mutationFn: (body: { employeeId: string; reason: string; expectedVersion: number }) =>
      customersApi.transferOwner(customer.id, body),
  });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(undefined);
    if (!employee) {
      setErrors({ employee: "Choose the new owner." });
      return;
    }
    const parsed = transferCustomerOwnerRequestSchema.safeParse({
      employeeId: employee.employeeId,
      reason,
      expectedVersion: customer.version,
    });
    if (!parsed.success) {
      const next: Errors = {};
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "reason") next.reason = issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    try {
      const updated = await transfer.mutateAsync(parsed.data);
      queryClient.setQueryData(customerKeys.detail(customer.id), updated);
      void queryClient.invalidateQueries({ queryKey: customerKeys.lists });
      onTransferred(updated);
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors.some((f) => f.code === "invalid_owner")) {
        // Someone became ineligible after the list loaded: clear the choice and reload the list.
        setEmployee(undefined);
        setErrors({
          employee:
            error.fieldErrors.find((f) => f.code === "invalid_owner")?.message ??
            INVALID_OWNER_MESSAGE,
        });
        void queryClient.invalidateQueries({
          queryKey: ["customers", "candidates", "transfer", customer.id],
        });
        return;
      }
      setSubmitError(customerMutationMessage(error));
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Transfer ownership"
      description="The new owner takes over this customer. The previous owner loses ownership."
    >
      <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4">
        <OwnerCandidatePicker
          label="New owner"
          value={employee}
          onChange={(next) => {
            setEmployee(next);
            setErrors((prev) => ({ ...prev, employee: undefined }));
          }}
          load={(q, page, signal) => customersApi.transferCandidates(customer.id, q, page, signal)}
          queryKeyFor={(q) => customerKeys.transferCandidates(customer.id, q)}
          error={errors.employee}
        />
        <div className="space-y-2">
          <Label htmlFor={reasonId}>Reason</Label>
          <p id={`${reasonId}-hint`} className="text-xs text-muted-foreground">
            At least 5 characters.
          </p>
          <Textarea
            id={reasonId}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            aria-invalid={errors.reason ? true : undefined}
            aria-describedby={
              errors.reason ? `${reasonId}-hint ${reasonId}-error` : `${reasonId}-hint`
            }
          />
          <FieldError id={`${reasonId}-error`} message={errors.reason} />
        </div>
        {submitError ? (
          <p role="alert" className="text-sm text-danger">
            {submitError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={transfer.isPending}>
            {transfer.isPending ? "Working..." : "Transfer ownership"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Offered whenever the server's allowedActions include transfer_owner (no employees.view needed, D-067). */
export function canOfferTransfer(customer: CustomerDetail): boolean {
  return customer.allowedActions.includes("transfer_owner");
}
