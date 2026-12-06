import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  approveCustomerAccessRequestSchema,
  rejectCustomerAccessRequestSchema,
  type CustomerAccessRequestReview,
} from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { customersApi } from "../api/customers-api";
import { customerMutationMessage } from "../messages";
import { customerKeys } from "../query-keys";

/**
 * Approve (optional note) or reject (note required, min 5 characters) an access request. The contract
 * schemas validate the note; the server answers 422 not_pending when someone decided first.
 */
export function ReviewDialog({
  mode,
  request,
  onClose,
  onDone,
}: {
  mode: "approve" | "reject";
  request: CustomerAccessRequestReview;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const fieldId = useId();
  const errorId = `${fieldId}-error`;
  const hintId = `${fieldId}-hint`;
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | undefined>();
  const review = useMutation({
    mutationFn: (value: string | undefined) =>
      mode === "approve"
        ? customersApi.approve(request.id, value)
        : customersApi.reject(request.id, value ?? ""),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: customerKeys.all });
      onDone(mode === "approve" ? "Access approved." : "Access rejected.");
    },
    onError: (error) => setSubmitError(customerMutationMessage(error)),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(undefined);
    const trimmed = note.trim();
    if (mode === "reject") {
      const parsed = rejectCustomerAccessRequestSchema.safeParse({ note: trimmed });
      if (!parsed.success) {
        setFieldError(parsed.error.issues[0]?.message ?? "Please give a reason.");
        return;
      }
      setFieldError(undefined);
      review.mutate(parsed.data.note);
      return;
    }
    const parsed = approveCustomerAccessRequestSchema.safeParse(
      trimmed === "" ? {} : { note: trimmed },
    );
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? "Check the note.");
      return;
    }
    setFieldError(undefined);
    review.mutate(parsed.data.note);
  }

  const isReject = mode === "reject";
  return (
    <Dialog
      open
      onClose={onClose}
      title={isReject ? "Reject access request" : "Approve access request"}
      description={
        isReject
          ? `Tell ${request.requester.name} why access to ${request.customer.displayName} is not granted.`
          : `${request.requester.name} will be able to see ${request.customer.displayName}. Ownership does not change.`
      }
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor={fieldId}>{isReject ? "Reason for rejecting" : "Note (optional)"}</Label>
          <Textarea
            id={fieldId}
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? `${hintId} ${errorId}` : hintId}
          />
          <p id={hintId} className="text-xs text-muted-foreground">
            {isReject ? "At least 5 characters." : "Optional. Up to 500 characters."}
          </p>
          <FieldError id={errorId} message={fieldError} />
        </div>
        {submitError ? (
          <p role="alert" className="text-sm text-danger">
            {submitError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={review.isPending}
            className={isReject ? "bg-danger hover:bg-red-800" : undefined}
          >
            {review.isPending ? "Working..." : isReject ? "Reject request" : "Approve access"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
