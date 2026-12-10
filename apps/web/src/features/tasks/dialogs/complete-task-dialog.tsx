import { completeTaskRequestSchema, type CompleteTaskRequest, type Task } from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { tasksApi } from "../api/tasks-api";
import { useTaskMutation } from "../hooks/use-task-mutation";
import { TASK_BUSINESS_MESSAGES, taskFormMessage } from "../messages";

/**
 * Marks an OPEN task done. A follow-up needs its outcome; the check here is a hint for the user, and the
 * server's 422 `outcome_required` is still mapped if it comes back. A general task may leave it empty.
 */
export function CompleteTaskDialog({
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
  const outcomeId = useId();
  const required = task.type === "FOLLOW_UP";
  const [outcome, setOutcome] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | undefined>();

  const complete = useTaskMutation(
    (body: CompleteTaskRequest) => tasksApi.complete(task.id, body),
    (done) => onDone(done),
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(undefined);
    const text = outcome.trim();
    if (required && !text) {
      setFieldError(TASK_BUSINESS_MESSAGES.outcome_required);
      return;
    }
    const parsed = completeTaskRequestSchema.safeParse({
      expectedVersion: task.version,
      outcome: text || undefined,
    });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? "Check the outcome and try again.");
      return;
    }
    setFieldError(undefined);
    complete.mutate(parsed.data, {
      onError: (error) => setFormError(taskFormMessage(error)),
    });
  }

  return (
    <Dialog open={open} onClose={onClose} title="Mark as done" description={task.title}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor={outcomeId}>
            {required ? "Outcome (required)" : "Outcome (optional)"}
          </Label>
          <p id={`${outcomeId}-hint`} className="text-xs text-muted-foreground">
            What happened? For example: the customer confirmed dates, or asked for a revised quote.
          </p>
          <Textarea
            id={outcomeId}
            maxLength={2000}
            value={outcome}
            aria-required={required || undefined}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={
              fieldError ? `${outcomeId}-hint ${outcomeId}-error` : `${outcomeId}-hint`
            }
            onChange={(event) => setOutcome(event.target.value)}
          />
          <FieldError id={`${outcomeId}-error`} message={fieldError} />
        </div>
        {formError ? (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={complete.isPending}>
            {complete.isPending ? "Saving..." : "Mark as done"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
