import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createCustomerAccessRequestSchema } from "@ghar/contracts";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { customersApi } from "../api/customers-api";
import { customerMutationMessage } from "../messages";
import { customerKeys } from "../query-keys";

/**
 * Request access by phone number (D-063). The contract validates the reason (min 5 characters); the
 * phone is the number the requester already typed, so no customer id is ever shown here.
 */
export function RequestAccessForm({ phoneE164 }: { phoneE164: string }) {
  const fieldId = useId();
  const errorId = `${fieldId}-error`;
  const hintId = `${fieldId}-hint`;
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | undefined>();
  const [sent, setSent] = useState(false);
  const request = useMutation({
    mutationFn: (value: string) => customersApi.requestAccess({ phone: phoneE164, reason: value }),
    onSuccess: () => {
      setSent(true);
      void queryClient.invalidateQueries({ queryKey: customerKeys.all });
    },
    onError: (error) => setSubmitError(customerMutationMessage(error)),
  });

  /** A plain button, not a form: this panel is rendered inside the create form, and nested forms are invalid. */
  function submit() {
    setSubmitError(undefined);
    const parsed = createCustomerAccessRequestSchema.safeParse({ phone: phoneE164, reason });
    if (!parsed.success) {
      setFieldError(
        parsed.error.issues.find((issue) => issue.path[0] === "reason")?.message ??
          "Please give a reason.",
      );
      return;
    }
    setFieldError(undefined);
    request.mutate(parsed.data.reason);
  }

  if (sent) {
    return (
      <p role="status" className="text-sm text-success">
        Request sent. You will see the decision under My access requests.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <Label htmlFor={fieldId}>Why do you need this customer?</Label>
      <Textarea
        id={fieldId}
        maxLength={500}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        aria-invalid={fieldError ? true : undefined}
        aria-describedby={fieldError ? `${hintId} ${errorId}` : hintId}
      />
      <p id={hintId} className="text-xs text-muted-foreground">
        At least 5 characters.
      </p>
      <FieldError id={errorId} message={fieldError} />
      {submitError ? (
        <p role="alert" className="text-sm text-danger">
          {submitError}
        </p>
      ) : null}
      <Button type="button" size="sm" disabled={request.isPending} onClick={submit}>
        {request.isPending ? "Sending..." : "Request access"}
      </Button>
    </div>
  );
}
