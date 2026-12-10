import type { Task, TaskStatus } from "@ghar/contracts";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Tabs } from "@/components/ui/tabs";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { CreateTaskDialog } from "../dialogs/create-task-dialog";
import { FollowUpAfterComplete } from "../components/follow-up-after-complete";
import { TaskListView, type TaskListBase } from "../components/task-list-view";
import { TaskStatusFilter } from "../components/task-status-filter";
import { dueTabFromParam, isDueTab, TASK_TABS, tabQuery, type TaskTab } from "../labels";
import { taskPermissions } from "../permissions";

const EMPTY_MESSAGES: Record<TaskTab, string> = {
  today: "Nothing is due today.",
  overdue: "No overdue tasks.",
  upcoming: "Nothing is due after today.",
  none: "No open tasks without a due date.",
  created: "You have not created any tasks.",
  all: "No tasks to show.",
};

/**
 * My tasks (CRM-5, D-081). Due tabs narrow the tasks assigned to the caller by IST due date; "Created by me" and
 * "All" use the other views. Private tasks are excluded by the server. Rows follow each task's allowedActions.
 */
export function TaskListPage() {
  const user = useAuthenticatedUser();
  const perms = taskPermissions(user);
  const [params] = useSearchParams();
  const [tab, setTab] = useState<TaskTab>(() => dueTabFromParam(params.get("due")));
  const [status, setStatus] = useState<TaskStatus>("OPEN");
  const [creating, setCreating] = useState(false);
  const [finished, setFinished] = useState<Task | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const base: TaskListBase = { ...tabQuery(tab), status };

  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="tasks-heading">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="tasks-heading" className="text-2xl font-semibold text-foreground">
          Follow-ups
        </h1>
        {perms.create && !creating ? (
          <Button variant="outline" onClick={() => setCreating(true)}>
            New general task
          </Button>
        ) : null}
      </header>

      <Tabs idPrefix="tasks" label="Task views" tabs={TASK_TABS} value={tab} onValueChange={setTab}>
        <div className="space-y-3 pt-4">
          <TaskStatusFilter value={status} onChange={setStatus} />
          {isDueTab(tab) && status !== "OPEN" ? (
            <p className="text-xs text-muted-foreground">Due filters apply to open tasks.</p>
          ) : null}
          {notice ? (
            <p role="status" className="text-sm text-success">
              {notice}
            </p>
          ) : null}
          <FollowUpAfterComplete finished={finished} onDismiss={() => setFinished(undefined)} />
          <TaskListView
            key={`${tab}-${status}`}
            base={base}
            emptyMessage={EMPTY_MESSAGES[tab]}
            onCompleted={setFinished}
          />
        </div>
      </Tabs>

      {creating ? (
        <CreateTaskDialog
          open
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            setNotice("Task added.");
          }}
          link={{}}
          canAssign={perms.assign}
        />
      ) : null}
    </section>
  );
}
