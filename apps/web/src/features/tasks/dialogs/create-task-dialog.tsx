import {
  CREATABLE_TASK_TYPES,
  createTaskRequestSchema,
  zodIssuesToFieldErrors,
  type CreateTaskRequest,
  type OwnerCandidate,
  type Task,
  type TaskType,
} from "@ghar/contracts";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { OwnerCandidatePicker } from "@/features/customers/components/owner-candidate-picker";
import { CrmField, applyFieldIssues, fieldProps } from "@/features/customers/crm/crm-field";
import { ApiError } from "@/lib/api/errors";
import { tasksApi } from "../api/tasks-api";
import { DueInputs } from "../components/due-inputs";
import { TASK_TYPE_LABELS } from "../labels";
import { taskFormMessage } from "../messages";
import { taskKeys } from "../query-keys";
import { DEFAULT_DUE_TIME, istToInstant } from "../ist";
import { useTaskMutation } from "../hooks/use-task-mutation";

const FIELDS = ["type", "title", "details", "dueDate"] as const;

/** The record a task is linked to. Empty means an unlinked GENERAL task. */
export interface TaskLink {
  customerId?: string | undefined;
  enquiryId?: string | undefined;
}

interface CreateValues {
  type: TaskType;
  title: string;
  details: string;
  dueDate: string;
  dueTime: string;
  isPrivate: boolean;
}

interface CreateTaskDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (task: Task) => void;
  /** Linked record. Empty = an unlinked GENERAL task (My tasks page). */
  link: TaskLink;
  /** Pre-filled type and title, for "Create follow-up" after a task is completed. */
  initial?: { type?: TaskType; title?: string };
  /** The assignee picker is shown only to holders of followups.assign (cosmetic; the API decides). */
  canAssign: boolean;
}

/** Form values to the contract body. Due date and time are converted here, in IST, to one instant. */
function prepare(
  values: CreateValues,
  link: TaskLink,
  assignee: OwnerCandidate | undefined,
): { body: CreateTaskRequest } | { issues: { path: string; message: string }[] } {
  const issues: { path: string; message: string }[] = [];
  if (!values.title.trim()) issues.push({ path: "title", message: "Add a short title." });
  let dueAt: string | undefined;
  if (values.dueDate) {
    dueAt = istToInstant(values.dueDate, values.dueTime || DEFAULT_DUE_TIME);
    if (!dueAt) issues.push({ path: "dueDate", message: "Enter a valid due date." });
  }
  if (issues.length > 0) return { issues };

  const parsed = createTaskRequestSchema.safeParse({
    type: values.type,
    title: values.title.trim(),
    details: values.details.trim() || undefined,
    dueAt,
    isPrivate: values.isPrivate,
    customerId: link.customerId,
    enquiryId: link.enquiryId,
    assigneeId: assignee?.employeeId,
  });
  return parsed.success ? { body: parsed.data } : { issues: zodIssuesToFieldErrors(parsed.error) };
}

/**
 * Creates a follow-up or general task. A linked record comes from the panel that opened the dialog, so the
 * link is never picked here. The private toggle and the assignee picker follow the server rules, and the
 * dialog keeps the form on any failure so nothing typed is lost.
 */
export function CreateTaskDialog({
  open,
  onClose,
  onCreated,
  link,
  initial,
  canAssign,
}: CreateTaskDialogProps) {
  const linked = Boolean(link.customerId || link.enquiryId);
  const [assignee, setAssignee] = useState<OwnerCandidate | undefined>();
  const [formError, setFormError] = useState<string | undefined>();
  const form = useForm<CreateValues>({
    defaultValues: {
      type: initial?.type ?? (linked ? "FOLLOW_UP" : "GENERAL"),
      title: initial?.title ?? "",
      details: "",
      dueDate: "",
      dueTime: DEFAULT_DUE_TIME,
      isPrivate: false,
    },
  });
  const { register, control, formState, setError, handleSubmit } = form;
  const errors = formState.errors;

  const create = useTaskMutation(
    (body: CreateTaskRequest) => tasksApi.create(body),
    (task) => onCreated(task),
  );

  const onSubmit = handleSubmit((values) => {
    setFormError(undefined);
    const prepared = prepare(values, link, assignee);
    if ("issues" in prepared) {
      const unmatched = applyFieldIssues(prepared.issues, FIELDS, setError);
      setFormError(unmatched[0]);
      return;
    }
    create.mutate(prepared.body, {
      onError: (error) => {
        const unmatched =
          error instanceof ApiError ? applyFieldIssues(error.fieldErrors, FIELDS, setError) : [];
        setFormError(taskFormMessage(error, unmatched));
      },
    });
  });

  const base = "create-task";
  const typeId = `${base}-type`;
  const titleId = `${base}-title`;
  const detailsId = `${base}-details`;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={linked ? "Add follow-up" : "New task"}
      description={linked ? undefined : "A general task is not linked to a customer or enquiry."}
    >
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
        {linked ? (
          <CrmField id={typeId} label="Type" error={errors.type?.message}>
            <Select {...fieldProps(typeId, errors.type?.message)} {...register("type")}>
              {CREATABLE_TASK_TYPES.map((type) => (
                <option key={type} value={type}>
                  {TASK_TYPE_LABELS[type]}
                </option>
              ))}
            </Select>
          </CrmField>
        ) : null}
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
              description="Only you, the assignee and the organisation owner can see this task. It does not appear on the activity timeline."
              checked={field.value}
              onCheckedChange={field.onChange}
            />
          )}
        />
        {canAssign ? (
          <OwnerCandidatePicker
            recordLabel="this task"
            label="Assign to (optional, default: you)"
            value={assignee}
            onChange={setAssignee}
            load={(q, page, signal) => tasksApi.assigneeCandidates(q, page, signal)}
            queryKeyFor={(q) => taskKeys.candidates(q)}
          />
        ) : null}
        {formError ? (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? "Saving..." : "Save"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
