import { useId, useState, type FormEvent } from "react";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { mutationErrorMessage } from "./api-messages";

export interface ReasonDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  confirmLabel: string;
  /** The contract's reason schema. Validation copy and limits come from it. */
  reasonSchema: z.ZodType<string>;
  /** Runs when the reason is valid. Resolve on success (the parent closes the dialog); throw on failure. */
  onConfirm: (reason: string) => Promise<void>;
  /** Destructive actions use the danger tone for the confirm button. */
  destructive?: boolean;
  /** Maps a failed confirm to the text shown in the dialog. Defaults to mutationErrorMessage. */
  errorMessage?: (error: unknown) => string;
}

/** Confirmation dialog that requires a reason, as the API does for every lifecycle change. */
export function ReasonDialog({
  open,
  onClose,
  title,
  description,
  confirmLabel,
  reasonSchema,
  onConfirm,
  destructive = false,
  errorMessage = mutationErrorMessage,
}: ReasonDialogProps) {
  const fieldId = useId();
  const errorId = `${fieldId}-error`;
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | undefined>();
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(undefined);
    const parsed = reasonSchema.safeParse(reason);
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? "Enter a reason.");
      return;
    }
    setFieldError(undefined);
    setPending(true);
    try {
      await onConfirm(parsed.data);
    } catch (error) {
      setSubmitError(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title={title} description={description}>
      <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor={fieldId}>Reason</Label>
          <Textarea
            id={fieldId}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? errorId : undefined}
            maxLength={500}
          />
          <FieldError id={errorId} message={fieldError} />
        </div>
        {submitError ? (
          <p role="alert" className="text-sm text-danger">
            {submitError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onClose()}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={pending}
            className={destructive ? "bg-danger hover:bg-red-800" : undefined}
          >
            {pending ? "Working..." : confirmLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
