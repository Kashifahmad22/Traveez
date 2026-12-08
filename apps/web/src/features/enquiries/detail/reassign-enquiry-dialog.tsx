import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  transferEnquiryOwnerRequestSchema,
  type EnquiryDetail,
  type OwnerCandidate,
} from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { OwnerCandidatePicker } from "@/features/customers/components/owner-candidate-picker";
import { ApiError } from "@/lib/api/errors";
import { enquiriesApi } from "../api/enquiries-api";
import { enquiryMutationMessage } from "../enquiry-messages";
import { enquiryKeys } from "../query-keys";
import { refreshAfterFailure, storeEnquiry } from "./enquiry-store";

export const INVALID_NEW_OWNER_MESSAGE =
  "This employee can no longer be the owner. Choose someone else.";

interface Errors {
  employee?: string | undefined;
  reason?: string | undefined;
}

/**
 * Reassigns an enquiry (D-050, D-067). Candidates come from the server for this enquiry, so no employee
 * directory is needed. `invalid_owner` from the server clears the choice and reloads the candidates.
 */
export function ReassignEnquiryDialog({
  enquiry,
  open,
  onClose,
  onDone,
}: {
  enquiry: EnquiryDetail;
  open: boolean;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const reasonId = useId();
  const queryClient = useQueryClient();
  const [employee, setEmployee] = useState<OwnerCandidate | undefined>();
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [submitError, setSubmitError] = useState<string | undefined>();

  const transfer = useMutation({
    mutationFn: (body: { employeeId: string; reason: string; expectedVersion: number }) =>
      enquiriesApi.transferOwner(enquiry.id, body),
    onSuccess: (updated) => {
      storeEnquiry(queryClient, updated);
      onDone(`Owner changed to ${updated.owner.name}.`);
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(undefined);
    if (!employee) {
      setErrors({ employee: "Choose the new owner." });
      return;
    }
    const parsed = transferEnquiryOwnerRequestSchema.safeParse({
      employeeId: employee.employeeId,
      reason,
      expectedVersion: enquiry.version,
    });
    if (!parsed.success) {
      const next: Errors = {};
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "reason") next.reason = issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    transfer.mutate(parsed.data, {
      onError: (error) => {
        if (
          error instanceof ApiError &&
          error.fieldErrors.some((f) => f.code === "invalid_owner")
        ) {
          setEmployee(undefined);
          setErrors({ employee: INVALID_NEW_OWNER_MESSAGE });
          void queryClient.invalidateQueries({
            queryKey: ["enquiries", "candidates", "transfer", enquiry.id],
          });
          return;
        }
        refreshAfterFailure(queryClient, enquiry.id, error);
        setSubmitError(enquiryMutationMessage(error));
      },
    });
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Reassign enquiry"
      description="The new owner takes over this enquiry. The previous owner loses ownership."
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        <OwnerCandidatePicker
          recordLabel="this enquiry"
          label="New owner"
          value={employee}
          onChange={(next) => {
            setEmployee(next);
            setErrors((prev) => ({ ...prev, employee: undefined }));
          }}
          load={(q, page, signal) => enquiriesApi.transferCandidates(enquiry.id, q, page, signal)}
          queryKeyFor={(q) => enquiryKeys.transferCandidates(enquiry.id, q)}
          error={errors.employee}
        />
        <div className="space-y-2">
          <Label htmlFor={reasonId}>Reason</Label>
          <p id={`${reasonId}-hint`} className="text-xs text-muted-foreground">
            At least 5 characters.
          </p>
          <Textarea
            id={reasonId}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            aria-invalid={errors.reason ? true : undefined}
            aria-describedby={
              errors.reason ? `${reasonId}-hint ${reasonId}-error` : `${reasonId}-hint`
            }
          />
          <FieldError id={`${reasonId}-error`} message={errors.reason} />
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
          <Button type="submit" disabled={transfer.isPending}>
            {transfer.isPending ? "Working..." : "Reassign"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
