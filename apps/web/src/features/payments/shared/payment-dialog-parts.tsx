import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { paymentMutationMessage } from "../messages";

/** A labelled control with its inline error. The error id is wired to aria-describedby by the caller. */
export function PaymentField({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error: string | undefined;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

/** A failed payment write, in plain words. What the user typed stays on screen. */
export function PaymentMutationAlert({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div
      role="alert"
      className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-danger"
    >
      {paymentMutationMessage(error)}
    </div>
  );
}

/** The two buttons of a confirmation step: go back to edit, or submit. */
export function ConfirmStepActions({
  backLabel = "Back",
  submitLabel,
  pendingLabel,
  pending,
  onBack,
  onSubmit,
}: {
  backLabel?: string;
  submitLabel: string;
  pendingLabel: string;
  pending: boolean;
  onBack: () => void;
  onSubmit: () => void;
}) {
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="outline" onClick={onBack} disabled={pending}>
        {backLabel}
      </Button>
      <Button type="button" disabled={pending} onClick={onSubmit}>
        {pending ? pendingLabel : submitLabel}
      </Button>
    </div>
  );
}
