import { endAssignmentRequestSchema, type ResourceType } from "@ghar/contracts";
import { ReasonDialog } from "../reason-dialog";
import { adminApi } from "../api/admin-api";
import { shortId } from "../shared/short-id";
import { assignmentErrorMessage, RESOURCE_TYPE_LABELS } from "./assignment-model";

export interface EndAssignmentDialogProps {
  assignmentId: string;
  resourceType: ResourceType;
  resourceId: string;
  employeeName: string;
  onClose: () => void;
  /** Runs after the API accepted the change; the parent refetches and closes the dialog. */
  onDone: () => void;
}

/** Reason dialog for ending one assignment. The reason is required, as the API requires it. */
export function EndAssignmentDialog({
  assignmentId,
  resourceType,
  resourceId,
  employeeName,
  onClose,
  onDone,
}: EndAssignmentDialogProps) {
  const typeLabel = RESOURCE_TYPE_LABELS[resourceType];
  return (
    <ReasonDialog
      open
      onClose={onClose}
      title="End assignment"
      description={`${typeLabel} ${shortId(resourceId)} will no longer be assigned to ${employeeName}.`}
      confirmLabel="End assignment"
      destructive
      reasonSchema={endAssignmentRequestSchema.shape.reason}
      errorMessage={(error) =>
        assignmentErrorMessage(error, { assigneeName: employeeName, resourceTypes: [resourceType] })
      }
      onConfirm={async (reason) => {
        await adminApi.endAssignment(assignmentId, { reason });
        onDone();
      }}
    />
  );
}
