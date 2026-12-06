import { useMutation, useQueryClient } from "@tanstack/react-query";
import { markAccessReviewedRequestSchema } from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { mutationErrorMessage } from "../api-messages";
import { adminApi, type In } from "../api/admin-api";
import { adminKeys } from "../query-keys";

/** Records that the owner reviewed this employee's access. Notes are optional; the API takes at most 1000. */
export function MarkReviewedForm({ employeeId }: { employeeId: string }) {
  const queryClient = useQueryClient();
  const notesId = useId();
  const errorId = `${notesId}-error`;
  const [notes, setNotes] = useState("");
  const [notesError, setNotesError] = useState<string | undefined>();
  const [saved, setSaved] = useState<string | undefined>();

  const mutation = useMutation({
    mutationFn: (body: In<typeof markAccessReviewedRequestSchema>) =>
      adminApi.markAccessReviewed(employeeId, body),
    onSuccess: () => {
      setNotes("");
      setSaved("Review recorded.");
      void queryClient.invalidateQueries({ queryKey: adminKeys.accessReview(employeeId) });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(undefined);
    const trimmed = notes.trim();
    const parsed = markAccessReviewedRequestSchema.safeParse(
      trimmed === "" ? {} : { notes: trimmed },
    );
    if (!parsed.success) {
      setNotesError(parsed.error.issues[0]?.message ?? "Check the notes.");
      return;
    }
    setNotesError(undefined);
    mutation.mutate(parsed.data);
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor={notesId}>Notes (optional)</Label>
        <Textarea
          id={notesId}
          value={notes}
          maxLength={1000}
          aria-invalid={notesError ? true : undefined}
          aria-describedby={notesError ? errorId : undefined}
          onChange={(event) => setNotes(event.target.value)}
        />
        <FieldError id={errorId} message={notesError} />
      </div>
      {mutation.isError ? (
        <p role="alert" className="text-sm text-danger">
          {mutationErrorMessage(mutation.error)}
        </p>
      ) : null}
      {saved ? (
        <p role="status" className="text-sm text-success">
          {saved}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Working..." : "Mark as reviewed"}
        </Button>
      </div>
    </form>
  );
}
