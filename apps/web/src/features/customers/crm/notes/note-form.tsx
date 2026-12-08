import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createNoteRequestSchema,
  NOTE_VISIBILITIES,
  updateNoteRequestSchema,
  zodIssuesToFieldErrors,
  type CreateNoteRequest,
  type Note,
  type UpdateNoteRequest,
} from "@ghar/contracts";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/errors";
import { crmApi } from "../../api/crm-api";
import { applyFieldIssues, CrmField, fieldProps } from "../crm-field";
import { crmSaveMessage, NOTE_NOT_EDITABLE_MESSAGE } from "../crm-messages";
import { crmKeys } from "../crm-query-keys";

const FIELDS = ["body", "visibility"] as const;

const VISIBILITY_COPY: Record<(typeof NOTE_VISIBILITIES)[number], string> = {
  PRIVATE: "Private: only you and the organisation owner can see this note",
  RECORD: "Team: anyone with CRM access to this customer can see this note",
};

interface NoteFormValues {
  body: string;
  /** "" until the user picks one: there is no default visibility. */
  visibility: string;
}

type Issue = { path: string; message: string };

type Save =
  | { kind: "create"; body: CreateNoteRequest }
  | { kind: "edit"; noteId: string; body: UpdateNoteRequest };

function prepare(
  values: NoteFormValues,
  note: Note | undefined,
): { save: Save } | { issues: Issue[] } {
  const issues: Issue[] = [];
  if (!values.body.trim()) issues.push({ path: "body", message: "Write the note first." });
  if (!values.visibility) {
    issues.push({ path: "visibility", message: "Choose who can see this note." });
  }
  if (issues.length > 0) return { issues };

  if (note) {
    const parsed = updateNoteRequestSchema.safeParse({
      expectedVersion: note.version,
      body: values.body.trim(),
      visibility: values.visibility,
    });
    if (!parsed.success) return { issues: zodIssuesToFieldErrors(parsed.error) };
    return { save: { kind: "edit", noteId: note.id, body: parsed.data } };
  }
  const parsed = createNoteRequestSchema.safeParse({
    body: values.body.trim(),
    visibility: values.visibility,
  });
  if (!parsed.success) return { issues: zodIssuesToFieldErrors(parsed.error) };
  return { save: { kind: "create", body: parsed.data } };
}

/**
 * Add a note, or (author only, and the section only offers it) edit a note's text and visibility.
 * Visibility is always an explicit choice. Nothing is inserted into the list locally: the list reloads.
 */
export function NoteForm({
  customerId,
  note,
  onDone,
  onCancel,
}: {
  customerId: string;
  note?: Note;
  onDone: () => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const form = useForm<NoteFormValues>({
    defaultValues: { body: note?.body ?? "", visibility: note?.visibility ?? "" },
  });
  const { register, formState, setError, handleSubmit } = form;
  const errors = formState.errors;
  const visibility = useWatch({ control: form.control, name: "visibility" });
  const [formError, setFormError] = useState<string | undefined>();

  const save = useMutation({
    mutationFn: (input: Save) =>
      input.kind === "create"
        ? crmApi.createNote(customerId, input.body)
        : crmApi.updateNote(input.noteId, input.body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: crmKeys.notes(customerId) });
      void queryClient.invalidateQueries({ queryKey: crmKeys.timelinePrefix(customerId) });
      onDone();
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(undefined);
    const prepared = prepare(values, note);
    if ("issues" in prepared) {
      const unmatched = applyFieldIssues(prepared.issues, FIELDS, setError);
      setFormError(unmatched[0]);
      return;
    }
    try {
      await save.mutateAsync(prepared.save);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404 && note) {
        // Not the author, or the note is no longer visible: refresh so the list matches the server.
        setFormError(NOTE_NOT_EDITABLE_MESSAGE);
        void queryClient.invalidateQueries({ queryKey: crmKeys.notes(customerId) });
        return;
      }
      const unmatched =
        error instanceof ApiError ? applyFieldIssues(error.fieldErrors, FIELDS, setError) : [];
      setFormError(unmatched[0] ?? crmSaveMessage(error));
    }
  });

  const base = note ? `note-${note.id}` : `note-new-${customerId}`;
  const bodyId = `${base}-body`;
  const groupName = `${base}-visibility`;

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      aria-label={note ? "Edit note" : "Add note"}
      className="space-y-4 rounded-md border border-border bg-muted/40 p-4"
    >
      <CrmField id={bodyId} label="Note" error={errors.body?.message}>
        <Textarea {...fieldProps(bodyId, errors.body?.message)} {...register("body")} />
      </CrmField>
      <fieldset
        className="space-y-2"
        aria-describedby={errors.visibility ? `${groupName}-error` : undefined}
      >
        <legend className="text-sm font-medium text-foreground">Who can see this note</legend>
        {NOTE_VISIBILITIES.map((value) => (
          <label key={value} className="flex items-start gap-2 text-sm text-foreground">
            <input
              type="radio"
              name={groupName}
              value={value}
              checked={visibility === value}
              onChange={() => form.setValue("visibility", value, { shouldDirty: true })}
              className="mt-1 h-4 w-4"
            />
            <span>{VISIBILITY_COPY[value]}</span>
          </label>
        ))}
        {errors.visibility ? (
          <p id={`${groupName}-error`} className="text-sm text-danger">
            {errors.visibility.message}
          </p>
        ) : null}
      </fieldset>
      {formError ? (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving..." : note ? "Save note" : "Add note"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
