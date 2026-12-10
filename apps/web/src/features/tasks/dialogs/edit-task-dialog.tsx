import {
  updateTaskRequestSchema,
  zodIssuesToFieldErrors,
  type Task,
  type UpdateTaskRequest,
} from "@ghar/contracts";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { CrmField, applyFieldIssues, fieldProps } from "@/features/customers/crm/crm-field";
import { ApiError } from "@/lib/api/errors";
import { tasksApi } from "../api/tasks-api";
import { DueInputs } from "../components/due-inputs";
import { DEFAULT_DUE_TIME, instantToIst, istToInstant, sameInstant } from "../ist";
import { useTaskMutation } from "../hooks/use-task-mutation";
import { taskFormMessage } from "../messages";

const FIELDS = ["title", "details", "dueDate"] as const;
export const NOTHING_CHANGED_MESSAGE = "Nothing has changed.";

interface EditValues {
  title: string;
  details: string;
  dueDate: string;
  dueTime: string;
  isPrivate: boolean;
}

type Issue = { path: string; message: string };

/**
 * Only the fields that changed are sent (the contract ignores an empty patch). A cleared details or due date
 * is sent as null. The due time is compared as typed, so an untouched due date keeps its exact stored instant.
 */
function buildPatch(
  task: Task,
  values: EditValues,
  initialDue: { date: string; time: string },
): { patch: Omit<UpdateTaskRequest, "expectedVersion"> } | { issues: Issue[] } {
  const issues: Issue[] = [];
  const title = values.title.trim();
  if (!title) issues.push({ path: "title", message: "Add a short title." });
  const patch: Omit<UpdateTaskRequest, "expectedVersion"> = {};
  if (title !== task.title) patch.title = title;

  const details = values.details.trim();
  if (details !== (task.details ?? "")) patch.details = details || null;

  const dueChanged = values.dueDate !== initialDue.date || values.dueTime !== initialDue.time;
  if (dueChanged) {
    if (!values.dueDate) {
      if (task.dueAt !== null) patch.dueAt = null;
    } else {
      const dueAt = istToInstant(values.dueDate, values.dueTime || DEFAULT_DUE_TIME);
      if (!dueAt) issues.push({ path: "dueDate", message: "Enter a valid due date." });
      else if (!sameInstant(dueAt, task.dueAt)) patch.dueAt = dueAt;
    }
  }

  if (values.isPrivate !== task.isPrivate) patch.isPrivate = values.isPrivate;
  return issues.length > 0 ? { issues } : { patch };
}

/** Edits an OPEN task's title, details, due date and privacy. Type, link and assignee never change here. */
export function EditTaskDialog({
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
  const [initialDue] = useState(() => {
    if (!task.dueAt) return { date: "", time: DEFAULT_DUE_TIME };
    return instantToIst(task.dueAt);
  });
  const [formError, setFormError] = useState<string | undefined>();
  const form = useForm<EditValues>({
    defaultValues: {
      title: task.title,
      details: task.details ?? "",
      dueDate: initialDue.date,
      dueTime: initialDue.time,
      isPrivate: task.isPrivate,
    },
  });
  const { register, control, formState, setError, handleSubmit } = form;
  const errors = formState.errors;

  const update = useTaskMutation(
    (body: UpdateTaskRequest) => tasksApi.update(task.id, body),
    (updated) => onDone(updated),
  );

  const onSubmit = handleSubmit((values) => {
    setFormError(undefined);
    const built = buildPatch(task, values, initialDue);
    if ("issues" in built) {
      setFormError(applyFieldIssues(built.issues, FIELDS, setError)[0]);
      return;
    }
    if (Object.keys(built.patch).length === 0) {
      setFormError(NOTHING_CHANGED_MESSAGE);
      return;
    }
    const parsed = updateTaskRequestSchema.safeParse({
      expectedVersion: task.version,
      ...built.patch,
    });
    if (!parsed.success) {
      setFormError(applyFieldIssues(zodIssuesToFieldErrors(parsed.error), FIELDS, setError)[0]);
      return;
    }
    update.mutate(parsed.data, {
      onError: (error) => {
        const unmatched =
          error instanceof ApiError ? applyFieldIssues(error.fieldErrors, FIELDS, setError) : [];
        setFormError(taskFormMessage(error, unmatched));
      },
    });
  });

  const base = `edit-task-${task.id}`;
  const titleId = `${base}-title`;
  const detailsId = `${base}-details`;

  return (
    <Dialog open={open} onClose={onClose} title="Edit task">
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
        <CrmField id={titleId} label="Title" error={errors.title?.message}>
          <Input
            {...fieldProps(titleId, errors.title?.message)}
            maxLength={200}
            autoComplete="off"
            {...register("title")}
          />
        </CrmField>
        <CrmField id={detailsId} label="Details (optional)" error={errors.details?.message}>
          <Textarea
            {...fieldProps(detailsId, errors.details?.message)}
            maxLength={2000}
            {...register("details")}
          />
        </CrmField>
        <DueInputs
          date={register("dueDate")}
          time={register("dueTime")}
          dateError={errors.dueDate?.message}
        />
        <Controller
          control={control}
          name="isPrivate"
          render={({ field }) => (
            <Switch
              label="Private"
              description="Only you, the assignee and the organisation owner can see this task."
              checked={field.value}
              onCheckedChange={field.onChange}
            />
          )}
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
          <Button type="submit" disabled={update.isPending}>
            {update.isPending ? "Saving..." : "Save changes"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
