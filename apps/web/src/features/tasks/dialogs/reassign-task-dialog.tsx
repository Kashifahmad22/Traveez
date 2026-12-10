import type { OwnerCandidate, Task } from "@ghar/contracts";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { OwnerCandidatePicker } from "@/features/customers/components/owner-candidate-picker";
import { tasksApi } from "../api/tasks-api";
import { useTaskMutation } from "../hooks/use-task-mutation";
import { TASK_BUSINESS_MESSAGES, taskFormMessage } from "../messages";
import { taskKeys } from "../query-keys";

/**
 * Hands an OPEN task to another employee. Candidates come from the server (followups.assign, visibility of the
 * linked record). Choosing the current assignee is caught here; the server's `assignee_unchanged` is mapped too.
 */
export function ReassignTaskDialog({
  task,
  open,
  onClose,
  onDone,
}: {
  task: Task;
  open: boolean;
  onClose: () => void;
  onDone: (task: Task) => void;
}) {
  const [assignee, setAssignee] = useState<OwnerCandidate | undefined>();
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | undefined>();

  const reassign = useTaskMutation(
    (body: { expectedVersion: number; assigneeId: string }) => tasksApi.reassign(task.id, body),
    (updated) => onDone(updated),
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(undefined);
    if (!assignee) {
      setFieldError("Choose who takes over this task.");
      return;
    }
    if (assignee.employeeId === task.assignee.employeeId) {
      setFieldError(TASK_BUSINESS_MESSAGES.assignee_unchanged);
      return;
    }
    setFieldError(undefined);
    reassign.mutate(
      { expectedVersion: task.version, assigneeId: assignee.employeeId },
      { onError: (error) => setFormError(taskFormMessage(error)) },
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Reassign task"
      description={`Currently with ${task.assignee.name}.`}
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        <OwnerCandidatePicker
          recordLabel="this task"
          label="New assignee"
          value={assignee}
          onChange={(next) => {
            setAssignee(next);
            setFieldError(undefined);
          }}
          load={(q, page, signal) => tasksApi.assigneeCandidates(q, page, signal)}
          queryKeyFor={(q) => taskKeys.candidates(q)}
          error={fieldError}
        />
        {formError ? (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={reassign.isPending}>
            {reassign.isPending ? "Saving..." : "Reassign"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
