import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { EmployeeDetail, ResourceType } from "@ghar/contracts";
import { RESOURCE_TYPES } from "@ghar/contracts";
import { useId, useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { adminApi } from "../api/admin-api";
import { adminKeys } from "../query-keys";
import { AssignmentsTable, type AssignmentRow } from "./assignments-table";
import {
  ASSIGNMENTS_EXPLAINER,
  bulkTransferableTypes,
  canManageType,
  includeEndedParam,
  RESOURCE_TYPE_LABELS,
} from "./assignment-model";
import { BulkTransferDialog } from "./bulk-transfer-dialog";
import { EndAssignmentDialog } from "./end-assignment-dialog";
import { TransferAssignmentDialog } from "./transfer-assignment-dialog";

type Dialog =
  { kind: "end"; row: AssignmentRow } | { kind: "transfer"; row: AssignmentRow } | { kind: "bulk" };

/**
 * Employee detail → Assignments tab. Lists the employee's assignments the viewer may see, and offers end,
 * transfer and bulk transfer where the viewer holds `<module>.assign`. Every control is cosmetic: the API
 * decides. After any change the list is refetched; nothing is updated optimistically.
 */
export function AssignmentsTab({ employee }: { employee: EmployeeDetail }) {
  const user = useAuthenticatedUser();
  const queryClient = useQueryClient();
  const typeId = useId();
  const endedId = useId();
  const [resourceType, setResourceType] = useState<ResourceType | "">("");
  const [includeEnded, setIncludeEnded] = useState(false);
  const [dialog, setDialog] = useState<Dialog | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const filters = {
    resourceType: resourceType || undefined,
    includeEnded: includeEndedParam(includeEnded),
  };
  const list = useQuery({
    queryKey: adminKeys.assignments(employee.id, filters),
    queryFn: ({ signal }) => adminApi.listEmployeeAssignments(employee.id, filters, signal),
  });
  const bulkTypes = bulkTransferableTypes(user);

  /** Refetch the list (and the review, which shows assignments) after a successful change. */
  function changed(message: string) {
    setDialog(undefined);
    setNotice(message);
    void queryClient.invalidateQueries({ queryKey: adminKeys.assignmentsAll });
    void queryClient.invalidateQueries({ queryKey: adminKeys.accessReview(employee.id) });
  }

  return (
    <section aria-labelledby="assignments-heading" className="space-y-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="assignments-heading" className="text-lg font-semibold text-foreground">
            Assignments
          </h2>
          {bulkTypes.length > 0 ? (
            <Button variant="outline" size="sm" onClick={() => setDialog({ kind: "bulk" })}>
              Bulk transfer
            </Button>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">{ASSIGNMENTS_EXPLAINER}</p>
      </div>

      <form
        role="search"
        aria-label="Filter assignments"
        onSubmit={(event) => event.preventDefault()}
        className="flex flex-wrap items-end gap-4"
      >
        <div className="space-y-2">
          <Label htmlFor={typeId}>Record type</Label>
          <Select
            id={typeId}
            value={resourceType}
            onChange={(event) => setResourceType(event.target.value as ResourceType | "")}
          >
            <option value="">All record types</option>
            {RESOURCE_TYPES.map((type) => (
              <option key={type} value={type}>
                {RESOURCE_TYPE_LABELS[type]}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex h-10 items-center gap-2">
          <input
            id={endedId}
            type="checkbox"
            className="h-4 w-4"
            checked={includeEnded}
            onChange={(event) => setIncludeEnded(event.target.checked)}
          />
          <Label htmlFor={endedId}>Include ended</Label>
        </div>
      </form>

      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}

      {list.isPending ? <LoadingState label="Loading assignments" /> : null}
      {list.isError ? (
        <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />
      ) : null}
      {list.isSuccess && list.data.length === 0 ? (
        <p
          role="status"
          className="rounded-md border border-border bg-surface p-6 text-center text-sm text-muted-foreground"
        >
          {includeEnded ? "No assignments." : "No active assignments."}
        </p>
      ) : null}
      {list.isSuccess && list.data.length > 0 ? (
        <AssignmentsTable
          rows={list.data}
          canManage={(row) => canManageType(user, row.resourceType)}
          onEnd={(row) => setDialog({ kind: "end", row })}
          onTransfer={(row) => setDialog({ kind: "transfer", row })}
        />
      ) : null}

      {dialog?.kind === "end" ? (
        <EndAssignmentDialog
          assignmentId={dialog.row.id}
          resourceType={dialog.row.resourceType}
          resourceId={dialog.row.resourceId}
          employeeName={employee.name}
          onClose={() => setDialog(undefined)}
          onDone={() => changed("Assignment ended.")}
        />
      ) : null}
      {dialog?.kind === "transfer" ? (
        <TransferAssignmentDialog
          assignmentId={dialog.row.id}
          resourceType={dialog.row.resourceType}
          resourceId={dialog.row.resourceId}
          fromEmployeeId={employee.id}
          fromEmployeeName={employee.name}
          onClose={() => setDialog(undefined)}
          onDone={() => changed("Assignment transferred.")}
        />
      ) : null}
      {dialog?.kind === "bulk" ? (
        <BulkTransferDialog
          fromEmployeeId={employee.id}
          fromEmployeeName={employee.name}
          allowedTypes={bulkTypes}
          onClose={() => setDialog(undefined)}
          onDone={(transferred) =>
            changed(
              transferred === 1
                ? "Transferred 1 assignment."
                : `Transferred ${transferred} assignments.`,
            )
          }
        />
      ) : null}
    </section>
  );
}
