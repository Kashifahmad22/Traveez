import { bulkTransferAssignmentsRequestSchema, type ResourceType } from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { adminApi } from "../api/admin-api";
import { EmployeePicker, type PickedEmployee } from "../shared/employee-picker";
import { assignmentErrorMessage, RESOURCE_TYPE_LABELS } from "./assignment-model";
import { transferExclusion } from "./transfer-assignment-dialog";

type BulkBody = Parameters<typeof adminApi.bulkTransferAssignments>[0];

export interface BulkTransferDialogProps {
  fromEmployeeId: string;
  fromEmployeeName: string;
  /** Only the types the viewer may bulk-transfer (scope all, D-050). */
  allowedTypes: readonly ResourceType[];
  onClose: () => void;
  /** Receives the number the API transferred. */
  onDone: (transferred: number) => void;
}

/**
 * Bulk transfer: choose record types, the target employee and a reason, then confirm. Nothing is sent
 * until the confirm step, so a mistaken selection costs one click to correct.
 */
export function BulkTransferDialog({
  fromEmployeeId,
  fromEmployeeName,
  allowedTypes,
  onClose,
  onDone,
}: BulkTransferDialogProps) {
  const user = useAuthenticatedUser();
  const reasonId = useId();
  const reasonErrorId = `${reasonId}-error`;
  const [selected, setSelected] = useState<ResourceType[]>([]);
  const [target, setTarget] = useState<PickedEmployee | undefined>();
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ types?: string; target?: string; reason?: string }>({});
  const [confirming, setConfirming] = useState<BulkBody | undefined>();
  const [submitError, setSubmitError] = useState<string | undefined>();
  const [pending, setPending] = useState(false);

  function toggle(type: ResourceType, on: boolean) {
    setSelected((current) =>
      on ? [...current.filter((t) => t !== type), type] : current.filter((t) => t !== type),
    );
  }

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(undefined);
    const next: { types?: string; target?: string; reason?: string } = {};
    if (selected.length === 0) next.types = "Choose at least one record type.";
    if (!target) next.target = "Choose the employee to transfer to.";
    const parsed = bulkTransferAssignmentsRequestSchema.safeParse({
      fromEmployeeId,
      toEmployeeId: target?.id ?? "",
      resourceTypes: selected,
      reason,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === "reason") next.reason = issue.message;
        if (key === "toEmployeeId" && !next.target) next.target = issue.message;
      }
    }
    setErrors(next);
    if (Object.keys(next).length > 0 || !parsed.success) return;
    setConfirming(parsed.data);
  }

  async function confirm() {
    if (!confirming || !target) return;
    setPending(true);
    setSubmitError(undefined);
    try {
      const result = await adminApi.bulkTransferAssignments(confirming);
      onDone(result.transferred);
    } catch (error) {
      setSubmitError(
        assignmentErrorMessage(error, { assigneeName: target.name, resourceTypes: selected }),
      );
    } finally {
      setPending(false);
    }
  }

  if (confirming && target) {
    const labels = confirming.resourceTypes.map((type) => RESOURCE_TYPE_LABELS[type]).join(", ");
    return (
      <Dialog
        open
        onClose={onClose}
        title="Confirm bulk transfer"
        description={`Move every active assignment of these record types from ${fromEmployeeName} to ${target.name}: ${labels}.`}
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">Reason: {confirming.reason}</p>
          {submitError ? (
            <p role="alert" className="text-sm text-danger">
              {submitError}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={pending} onClick={() => setConfirming(undefined)}>
              Back
            </Button>
            <Button disabled={pending} onClick={() => void confirm()}>
              {pending ? "Working..." : "Confirm transfer"}
            </Button>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Bulk transfer assignments"
      description={`Move active assignments from ${fromEmployeeName} to another employee.`}
    >
      <form onSubmit={review} noValidate className="space-y-4">
        <fieldset
          className="space-y-2"
          aria-describedby={errors.types ? `${reasonId}-types` : undefined}
        >
          <legend className="text-sm font-medium text-foreground">Record types</legend>
          {allowedTypes.map((type) => (
            <label key={type} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={selected.includes(type)}
                onChange={(event) => toggle(type, event.target.checked)}
              />
              {RESOURCE_TYPE_LABELS[type]}
            </label>
          ))}
          <FieldError id={`${reasonId}-types`} message={errors.types} />
        </fieldset>
        <EmployeePicker
          label="Transfer to"
          value={target}
          onChange={setTarget}
          exclude={transferExclusion(user, fromEmployeeId)}
          error={errors.target}
        />
        <div className="space-y-2">
          <Label htmlFor={reasonId}>Reason</Label>
          <Textarea
            id={reasonId}
            value={reason}
            maxLength={500}
            aria-invalid={errors.reason ? true : undefined}
            aria-describedby={errors.reason ? reasonErrorId : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
          <FieldError id={reasonErrorId} message={errors.reason} />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onClose()}>
            Cancel
          </Button>
          <Button type="submit">Review transfer</Button>
        </div>
      </form>
    </Dialog>
  );
}
