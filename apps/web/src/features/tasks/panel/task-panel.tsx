import type { Task, TaskStatus } from "@ghar/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { CrmSection } from "@/features/customers/crm/crm-section";
import { CreateTaskDialog } from "../dialogs/create-task-dialog";
import { FollowUpAfterComplete } from "../components/follow-up-after-complete";
import { TaskListView, type TaskListBase } from "../components/task-list-view";
import { TaskStatusFilter } from "../components/task-status-filter";
import { taskPermissions } from "../permissions";

const EMPTY_BY_STATUS: Record<TaskStatus, string> = {
  OPEN: "No open follow-ups on this record.",
  DONE: "No completed follow-ups on this record.",
  CANCELLED: "No cancelled follow-ups on this record.",
};

/** The record the panel belongs to: exactly one of a customer or an enquiry. */
export type RecordLink = { customerId: string } | { enquiryId: string };

/**
 * The tasks of one customer or enquiry (view=all, so every task the caller may see on this record). Open by
 * default; the status filter shows done and cancelled ones. Hidden without followups.view (cosmetic: the API
 * still decides every request). "Add follow-up" needs followups.create and is linked to this record.
 */
export function TaskPanel({ link, sectionId }: { link: RecordLink; sectionId: string }) {
  const user = useAuthenticatedUser();
  const perms = taskPermissions(user);
  const [status, setStatus] = useState<TaskStatus>("OPEN");
  const [creating, setCreating] = useState(false);
  const [finished, setFinished] = useState<Task | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  if (!perms.view) return null;

  const scope =
    "customerId" in link ? { customerId: link.customerId } : { enquiryId: link.enquiryId };
  const base: TaskListBase = { view: "all", status, ...scope };

  return (
    <CrmSection
      id={sectionId}
      title="Follow-ups"
      action={
        perms.create && !creating ? (
          <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
            Add follow-up
          </Button>
        ) : null
      }
    >
      <TaskStatusFilter value={status} onChange={setStatus} />
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}
      <FollowUpAfterComplete finished={finished} onDismiss={() => setFinished(undefined)} />
      <TaskListView
        key={status}
        base={base}
        emptyMessage={EMPTY_BY_STATUS[status]}
        onCompleted={setFinished}
      />
      {creating ? (
        <CreateTaskDialog
          open
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            setNotice("Follow-up added.");
          }}
          link={link}
          canAssign={perms.assign}
        />
      ) : null}
    </CrmSection>
  );
}
