import type { Task } from "@ghar/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { CreateTaskDialog, type TaskLink } from "../dialogs/create-task-dialog";
import { taskPermissions } from "../permissions";

/**
 * After a task is marked done, offers a follow-up prefilled from it (same record, same title). There is no reopen
 * action anywhere: the next step is always a new task. Shown only when the finished task is linked and the caller
 * may create tasks.
 */
export function FollowUpAfterComplete({
  finished,
  onDismiss,
}: {
  finished: Task | undefined;
  onDismiss: () => void;
}) {
  const user = useAuthenticatedUser();
  const perms = taskPermissions(user);
  const [creating, setCreating] = useState(false);
  if (!finished) return null;

  const offerable = Boolean(finished.enquiryId || finished.customerId);
  const link: TaskLink = finished.enquiryId
    ? { enquiryId: finished.enquiryId }
    : { customerId: finished.customerId ?? undefined };
  const canOffer = offerable && perms.create;

  return (
    <>
      <div
        role="status"
        className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 p-3 text-sm"
      >
        <span className="text-foreground">Marked done: {finished.title}.</span>
        {canOffer ? (
          <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
            Create follow-up
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
      {creating ? (
        <CreateTaskDialog
          open
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            onDismiss();
          }}
          link={link}
          initial={{ type: "FOLLOW_UP", title: finished.title }}
          canAssign={perms.assign}
        />
      ) : null}
    </>
  );
}
