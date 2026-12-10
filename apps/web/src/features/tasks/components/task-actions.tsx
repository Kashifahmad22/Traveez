import type { Task, TaskAllowedAction } from "@ghar/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { CancelTaskDialog } from "../dialogs/cancel-task-dialog";
import { CompleteTaskDialog } from "../dialogs/complete-task-dialog";
import { EditTaskDialog } from "../dialogs/edit-task-dialog";
import { ReassignTaskDialog } from "../dialogs/reassign-task-dialog";

const ACTION_LABELS: Record<TaskAllowedAction, string> = {
  edit: "Edit",
  complete: "Mark done",
  cancel: "Cancel task",
  reassign: "Reassign",
};

/**
 * One button per action the server allows for this task (`allowedActions`), and nothing when the list is
 * empty. Each opens its dialog; a finished completion is handed up so the page can offer a follow-up.
 */
export function TaskActions({
  task,
  onCompleted,
}: {
  task: Task;
  onCompleted?: ((done: Task) => void) | undefined;
}) {
  const [active, setActive] = useState<TaskAllowedAction | undefined>();
  // Payment reminders are system-managed (D-082): never editable, whatever the server lists.
  const actions = task.allowedActions.filter(
    (action) => !(action === "edit" && task.type === "PAYMENT_REMINDER"),
  );
  if (actions.length === 0) return null;

  const close = () => setActive(undefined);
  return (
    <div className="flex flex-wrap gap-2">
      {actions.map((action) => (
        <Button
          key={action}
          variant="outline"
          size="sm"
          aria-label={`${ACTION_LABELS[action]}: ${task.title}`}
          onClick={() => setActive(action)}
        >
          {ACTION_LABELS[action]}
        </Button>
      ))}
      {active === "edit" ? (
        <EditTaskDialog task={task} open onClose={close} onDone={close} />
      ) : null}
      {active === "complete" ? (
        <CompleteTaskDialog
          task={task}
          open
          onClose={close}
          onDone={(done) => {
            close();
            onCompleted?.(done);
          }}
        />
      ) : null}
      {active === "cancel" ? (
        <CancelTaskDialog task={task} open onClose={close} onDone={close} />
      ) : null}
      {active === "reassign" ? (
        <ReassignTaskDialog task={task} open onClose={close} onDone={close} />
      ) : null}
    </div>
  );
}
