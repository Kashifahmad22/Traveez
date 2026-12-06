import { useMutation, useQueryClient } from "@tanstack/react-query";
import { reapplyTemplateRequestSchema } from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ApplyModeField, canSubmitMode, type ApplyMode } from "../access/apply-mode-field";
import { adminApi } from "../api/admin-api";
import { FORBIDDEN_CHANGE_MESSAGE, mutationErrorMessage } from "../api-messages";
import { isForbiddenError } from "../access/access-action-errors";
import { cachedEmployeeNames } from "../employees/cached-employee-names";
import { adminKeys } from "../query-keys";
import type { ReapplyOutcome } from "./reapply-results";

export interface ReapplyDialogProps {
  templateId: string;
  templateName: string;
  onClose: () => void;
  onDone: (outcome: ReapplyOutcome) => void;
}

/**
 * Re-apply the template to every employee whose access was last set from it. No employee subset here:
 * the server uses its own set when none is sent. Merge is the default; replace needs the confirmation.
 */
export function ReapplyDialog(props: ReapplyDialogProps) {
  return (
    <Dialog
      open
      size="lg"
      onClose={props.onClose}
      title="Re-apply template"
      description="Applies this template again to every employee whose access was last set from it. Edits to the template take effect only through this step."
    >
      <ReapplyForm {...props} />
    </Dialog>
  );
}

function ReapplyForm({ templateId, templateName, onClose, onDone }: ReapplyDialogProps) {
  const queryClient = useQueryClient();
  const fieldId = useId();
  const errorId = `${fieldId}-error`;
  const [mode, setMode] = useState<ApplyMode>("merge");
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | undefined>();

  const mutation = useMutation({
    mutationFn: (body: { mode: ApplyMode; reason: string }) =>
      adminApi.reapplyTemplate(templateId, body),
  });
  const modeReady = canSubmitMode(mode, confirmed);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(undefined);
    if (!modeReady) return;
    const parsed = reapplyTemplateRequestSchema.safeParse({ mode, reason });
    if (!parsed.success) {
      setReasonError(parsed.error.issues[0]?.message ?? "Enter a reason.");
      return;
    }
    setReasonError(undefined);
    try {
      const response = await mutation.mutateAsync({
        mode: parsed.data.mode,
        reason: parsed.data.reason,
      });
      void queryClient.invalidateQueries({ queryKey: adminKeys.templates });
      void queryClient.invalidateQueries({ queryKey: adminKeys.template(templateId) });
      void queryClient.invalidateQueries({ queryKey: ["admin", "access"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "employees"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "employee"] });
      void queryClient.invalidateQueries({ queryKey: adminKeys.accessReviews });
      onDone({
        templateName,
        mode: parsed.data.mode,
        results: response.results,
        names: cachedEmployeeNames(queryClient),
      });
    } catch (failure) {
      setSubmitError(
        isForbiddenError(failure) ? FORBIDDEN_CHANGE_MESSAGE : mutationErrorMessage(failure),
      );
    }
  }

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-5">
      <ApplyModeField
        mode={mode}
        onModeChange={(next) => {
          setMode(next);
          setConfirmed(false);
        }}
        confirmed={confirmed}
        onConfirmedChange={setConfirmed}
        disabled={mutation.isPending}
      />
      <div className="space-y-2">
        <Label htmlFor={fieldId}>Reason</Label>
        <Textarea
          id={fieldId}
          value={reason}
          maxLength={500}
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={reasonError ? errorId : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        <FieldError id={errorId} message={reasonError} />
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
        <Button type="submit" disabled={!modeReady || mutation.isPending}>
          {mutation.isPending ? "Re-applying..." : "Re-apply template"}
        </Button>
      </div>
    </form>
  );
}
