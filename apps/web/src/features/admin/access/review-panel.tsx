import { MODULES, updateEmployeeAccessRequestSchema, type Module } from "@ghar/contracts";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { AdminApi } from "../api/admin-api";
import {
  ACTION_LABELS,
  bpsToPercentText,
  describeViolation,
  MODULE_LABELS,
  SCOPE_LABELS,
  SENSITIVE_LABELS,
} from "./access-model";
import { describeChange } from "./describe-change";

export type AccessPreview = Awaited<ReturnType<AdminApi["previewAccess"]>>;

const reasonSchema = updateEmployeeAccessRequestSchema.shape.reason;

export function isReasonValid(reason: string): boolean {
  return reasonSchema.safeParse(reason).success;
}

/**
 * The review step before saving. Everything shown comes from the preview response: the change list,
 * the resulting access, delegation violations and the second-factor notices. The UI does not decide
 * what is allowed; a violation only disables Save because the API said so.
 */
export function ReviewPanel({
  response,
  reason,
  onReasonChange,
  canSave,
  saving,
  onSave,
  submitLabel = "Save access",
  savingLabel = "Saving...",
}: {
  response: AccessPreview;
  reason: string;
  onReasonChange: (reason: string) => void;
  canSave: boolean;
  saving: boolean;
  onSave: () => void;
  /** Button text: "Save access" for the grid, "Apply template" or "Copy access" from the dialogs. */
  submitLabel?: string;
  savingLabel?: string;
}) {
  const reasonId = useId();
  const errorId = `${reasonId}-error`;
  const sections = describeChange(response.change);
  const proposed = MODULES.map((module) => ({
    module,
    grants: response.proposed.grants.filter((grant) => grant.module === module),
  })).filter((group) => group.grants.length > 0);
  const reasonError = reason.length > 0 && !isReasonValid(reason);

  return (
    <section
      aria-labelledby="review-heading"
      className="space-y-4 rounded-md border border-border bg-surface p-4"
    >
      <h3 id="review-heading" className="text-base font-semibold text-foreground">
        Review changes
      </h3>

      {response.sessionsWillBeRevoked ? (
        <p
          role="alert"
          className="rounded-md border border-danger bg-red-50 p-3 text-sm font-medium text-danger"
        >
          Saving signs this employee out everywhere. They must set up two-step verification at their
          next sign-in.
        </p>
      ) : response.secondFactorRequiredAfter ? (
        <p className="text-sm text-foreground">
          Two-step verification will be required at their next sign-in.
        </p>
      ) : null}

      {response.violations.length > 0 ? (
        <div role="alert" className="space-y-2 rounded-md border border-danger bg-red-50 p-3">
          <p className="text-sm font-medium text-danger">You cannot save these changes.</p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-danger">
            {response.violations.map((violation, index) => (
              <li key={`${violation.code}-${index}`}>{describeViolation(violation)}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div>
        <h4 className="text-sm font-medium text-foreground">What changes</h4>
        {sections.length === 0 ? (
          <p className="text-sm text-muted-foreground">No changes to save.</p>
        ) : (
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {sections.map((section) => (
              <div key={section.heading}>
                <h5 className="text-sm font-medium">{section.heading}</h5>
                <ul className="list-disc pl-5 text-sm">
                  {section.items.map((item, index) => (
                    <li key={`${section.heading}-${index}`}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <h4 className="text-sm font-medium text-foreground">Resulting access</h4>
        {proposed.length === 0 ? (
          <p className="text-sm text-muted-foreground">No module access.</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {proposed.map(({ module, grants }) => (
              <li key={module}>
                <span className="font-medium">{MODULE_LABELS[module as Module]}:</span>{" "}
                {grants
                  .map((grant) => `${ACTION_LABELS[grant.action]} (${SCOPE_LABELS[grant.scope]})`)
                  .join(", ")}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-sm">
          Sensitive data:{" "}
          {response.proposed.sensitive.length === 0
            ? "none"
            : response.proposed.sensitive.map((key) => SENSITIVE_LABELS[key].label).join(", ")}
        </p>
        <p className="text-sm">
          Maximum discount: {bpsToPercentText(response.proposed.maxDiscountBps)}%
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor={reasonId}>Reason for this change</Label>
        <Textarea
          id={reasonId}
          value={reason}
          maxLength={500}
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={reasonError ? errorId : undefined}
          onChange={(event) => onReasonChange(event.target.value)}
        />
        <FieldError
          id={errorId}
          message={reasonError ? "Enter a reason of 5 to 500 characters." : undefined}
        />
      </div>

      <div className="flex justify-end">
        <Button onClick={onSave} disabled={!canSave}>
          {saving ? savingLabel : submitLabel}
        </Button>
      </div>
    </section>
  );
}
