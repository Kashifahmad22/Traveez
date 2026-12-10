import { cancelTaskRequestSchema, type Task } from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { tasksApi } from "../api/tasks-api";
import { useTaskMutation } from "../hooks/use-task-mutation";
import { taskFormMessage } from "../messages";

export const CANCEL_REASON_MESSAGE = "Give a reason of at least 5 characters.";

/**
 * Cancels an OPEN task with a reason. A cancelled task is final: it cannot be reopened, so the copy says a
 * new task is needed if the follow-up is still wanted.
 */
export function CancelTaskDialog({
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
  const reasonId = useId();
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | undefined>();

  const cancel = useTaskMutation(
    (body: { expectedVersion: number; reason: string }) => tasksApi.cancel(task.id, body),
    (cancelled) => onDone(cancelled),
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(undefined);
    if (reason.trim().length < 5) {
      setFieldError(CANCEL_REASON_MESSAGE);
      return;
    }
    const parsed = cancelTaskRequestSchema.safeParse({ expectedVersion: task.version, reason });
    if (!parsed.success) {
      setFieldError(CANCEL_REASON_MESSAGE);
      return;
    }
    setFieldError(undefined);
    cancel.mutate(parsed.data, { onError: (error) => setFormError(taskFormMessage(error)) });
  }

  return (
    <Dialog open={open} onClose={onClose} title="Cancel task" description={task.title}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <p className="text-sm text-muted-foreground">
          A cancelled task cannot be reopened. If the follow-up is still needed, create a new task.
        </p>
        <div className="space-y-2">
          <Label htmlFor={reasonId}>Reason</Label>
          <p id={`${reasonId}-hint`} className="text-xs text-muted-foreground">
            At least 5 characters.
          </p>
          <Textarea
            id={reasonId}
            maxLength={1000}
            value={reason}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={
              fieldError ? `${reasonId}-hint ${reasonId}-error` : `${reasonId}-hint`
            }
            onChange={(event) => setReason(event.target.value)}
          />
          <FieldError id={`${reasonId}-error`} message={fieldError} />
        </div>
        {formError ? (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Keep task
          </Button>
          <Button
            type="submit"
            variant="outline"
            className="text-danger"
            disabled={cancel.isPending}
          >
            {cancel.isPending ? "Cancelling..." : "Cancel task"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
