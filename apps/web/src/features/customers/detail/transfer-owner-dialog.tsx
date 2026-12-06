import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  hasPermission,
  permissionKey,
  transferCustomerOwnerRequestSchema,
  type CurrentUser,
  type CustomerDetail,
} from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EmployeePicker, type PickedEmployee } from "@/features/admin/shared/employee-picker";
import { customersApi } from "../api/customers-api";
import { customerMutationMessage } from "../messages";
import { customerKeys } from "../query-keys";

interface Errors {
  employee?: string | undefined;
  reason?: string | undefined;
}

/**
 * Owner transfer (D-050). The employee list comes from GET /employees, so this dialog is only offered
 * to callers who also hold employees.view (the parent checks that). The server applies the transfer rules.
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
  const [employee, setEmployee] = useState<PickedEmployee | undefined>();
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
      employeeId: employee.id,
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
        <EmployeePicker
          label="New owner"
          value={employee}
          onChange={(next) => {
            setEmployee(next);
            setErrors((prev) => ({ ...prev, employee: undefined }));
          }}
          exclude={(candidate) => candidate.id === customer.owner.employeeId}
          error={errors.employee}
        />
        <div className="space-y-2">
          <Label htmlFor={reasonId}>Reason</Label>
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
          <p id={`${reasonId}-hint`} className="text-xs text-muted-foreground">
            At least 5 characters.
          </p>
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

/** Whether the transfer control may be offered: the server must allow it and the employee list must be readable. */
export function canOfferTransfer(customer: CustomerDetail, user: CurrentUser): boolean {
  return (
    customer.allowedActions.includes("transfer_owner") &&
    hasPermission(user, permissionKey("employees", "view"))
  );
}
