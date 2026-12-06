import {
  type CurrentUser,
  transferAssignmentRequestSchema,
  type ResourceType,
} from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { adminApi } from "../api/admin-api";
import { EmployeePicker, type PickedEmployee } from "../shared/employee-picker";
import { shortId } from "../shared/short-id";
import { assignmentErrorMessage, RESOURCE_TYPE_LABELS } from "./assignment-model";

/** Employees a transfer may not target: the current assignee, and yourself unless you are the owner. */
export function transferExclusion(user: CurrentUser, currentEmployeeId: string) {
  return (employee: { id: string }) =>
    employee.id === currentEmployeeId || (!user.isOwner && employee.id === user.employeeId);
}

export interface TransferAssignmentDialogProps {
  assignmentId: string;
  resourceType: ResourceType;
  resourceId: string;
  fromEmployeeId: string;
  fromEmployeeName: string;
  onClose: () => void;
  onDone: () => void;
}

/** Moves one assignment to another employee. The API checks the new assignee's module view access. */
export function TransferAssignmentDialog({
  assignmentId,
  resourceType,
  resourceId,
  fromEmployeeId,
  fromEmployeeName,
  onClose,
  onDone,
}: TransferAssignmentDialogProps) {
  const user = useAuthenticatedUser();
  const reasonId = useId();
  const [target, setTarget] = useState<PickedEmployee | undefined>();
  const [reason, setReason] = useState("");
  const [targetError, setTargetError] = useState<string | undefined>();
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | undefined>();
  const [pending, setPending] = useState(false);
  const typeLabel = RESOURCE_TYPE_LABELS[resourceType];
  const errorId = `${reasonId}-error`;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(undefined);
    setTargetError(undefined);
    setReasonError(undefined);
    if (!target) {
      setTargetError("Choose the employee to transfer to.");
      return;
    }
    const parsed = transferAssignmentRequestSchema.safeParse({ toEmployeeId: target.id, reason });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "reason") setReasonError(issue.message);
        if (issue.path[0] === "toEmployeeId") setTargetError(issue.message);
      }
      return;
    }
    setPending(true);
    try {
      await adminApi.transferAssignment(assignmentId, parsed.data);
      onDone();
    } catch (error) {
      setSubmitError(
        assignmentErrorMessage(error, {
          assigneeName: target.name,
          resourceTypes: [resourceType],
        }),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Transfer assignment"
      description={`Move ${typeLabel} ${shortId(resourceId)} from ${fromEmployeeName} to another employee.`}
    >
      <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4">
        <EmployeePicker
          label="Transfer to"
          value={target}
          onChange={setTarget}
          exclude={transferExclusion(user, fromEmployeeId)}
          error={targetError}
        />
        <div className="space-y-2">
          <Label htmlFor={reasonId}>Reason</Label>
          <Textarea
            id={reasonId}
            value={reason}
            maxLength={500}
            aria-invalid={reasonError ? true : undefined}
            aria-describedby={reasonError ? errorId : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
          <FieldError id={errorId} message={reasonError} />
        </div>
        {submitError ? (
          <p role="alert" className="text-sm text-danger">
            {submitError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onClose()}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Working..." : "Transfer assignment"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
