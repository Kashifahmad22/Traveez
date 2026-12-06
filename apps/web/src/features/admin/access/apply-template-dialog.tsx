import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { EmployeeAccessConfig } from "@ghar/contracts";
import { useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { adminApi } from "../api/admin-api";
import { FORBIDDEN_CHANGE_MESSAGE, mutationErrorMessage } from "../api-messages";
import { adminKeys } from "../query-keys";
import { ApplyModeField, canSubmitMode, type ApplyMode } from "./apply-mode-field";
import { isForbiddenError, isVersionConflict } from "./access-action-errors";
import { ReviewPanel, isReasonValid, type AccessPreview } from "./review-panel";
import type { PermissionTemplate } from "../template-types";

export interface ApplyTemplateDialogProps {
  employeeId: string;
  /**
   * permissionsVersion of the access the editor shows as saved (owned by AccessEditor). The preview must
   * match it, and the apply sends exactly the version that was previewed.
   */
  baseVersion: number;
  onClose: () => void;
  /** Called with the server's saved access. Nothing is applied before this. */
  onApplied: (saved: EmployeeAccessConfig, templateName: string) => void;
  /** 409: someone changed the access. The caller shows the conflict panel and closes this dialog. */
  onConflict: () => void;
}

/**
 * Apply a template to this employee. Flow: choose template and mode, preview (server diff, resulting
 * access, delegation violations), reason, apply. Nothing changes on screen until the API saves.
 */
export function ApplyTemplateDialog(props: ApplyTemplateDialogProps) {
  return (
    <Dialog
      open
      size="lg"
      onClose={props.onClose}
      title="Apply a template"
      description="Applying copies the template's access onto this employee. Editing the template later does not change this employee."
    >
      <ApplyTemplateForm {...props} />
    </Dialog>
  );
}

function ApplyTemplateForm({
  employeeId,
  baseVersion,
  onClose,
  onApplied,
  onConflict,
}: ApplyTemplateDialogProps) {
  const queryClient = useQueryClient();
  const templates = useQuery({
    queryKey: adminKeys.templates,
    queryFn: ({ signal }) => adminApi.listTemplates(signal),
    placeholderData: keepPreviousData,
  });
  const [templateId, setTemplateId] = useState("");
  const [mode, setMode] = useState<ApplyMode>("merge");
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [review, setReview] = useState<AccessPreview | undefined>();
  const [error, setError] = useState<string | undefined>();

  const previewMutation = useMutation({
    mutationFn: () => adminApi.previewAccess(employeeId, { source: "template", templateId, mode }),
  });
  const applyMutation = useMutation({
    // The version is the one the preview was checked against, never a newer one fetched meanwhile.
    mutationFn: (previewedVersion: number) =>
      adminApi.applyTemplate(employeeId, {
        templateId,
        mode,
        expectedPermissionsVersion: previewedVersion,
        reason: reason.trim(),
      }),
  });

  const chosen: PermissionTemplate | undefined = (templates.data ?? []).find(
    (t) => t.id === templateId,
  );
  const modeReady = canSubmitMode(mode, confirmed);
  const blocked = review ? review.violations.length > 0 : true;
  const canReview = templateId !== "" && modeReady && !previewMutation.isPending;
  const canApply =
    review !== undefined &&
    !blocked &&
    modeReady &&
    isReasonValid(reason) &&
    !applyMutation.isPending;

  function changed(update: () => void) {
    update();
    setReview(undefined);
    setError(undefined);
  }

  async function onReview() {
    setError(undefined);
    try {
      const response = await previewMutation.mutateAsync();
      if (response.currentPermissionsVersion !== baseVersion) {
        // The access changed since the editor loaded it: same recovery as a 409 (nothing applied).
        setReview(undefined);
        onConflict();
        return;
      }
      setReview(response);
    } catch (failure) {
      setReview(undefined);
      setError(
        isForbiddenError(failure) ? FORBIDDEN_CHANGE_MESSAGE : mutationErrorMessage(failure),
      );
    }
  }

  async function onApply() {
    if (!canApply || !chosen || !review) return;
    setError(undefined);
    try {
      const saved = await applyMutation.mutateAsync(review.currentPermissionsVersion);
      void queryClient.invalidateQueries({ queryKey: adminKeys.templates });
      onApplied(saved, chosen.name);
    } catch (failure) {
      if (isVersionConflict(failure)) {
        onConflict();
        return;
      }
      setError(
        isForbiddenError(failure) ? FORBIDDEN_CHANGE_MESSAGE : mutationErrorMessage(failure),
      );
    }
  }

  let picker;
  if (templates.isPending) picker = <LoadingState label="Loading templates" />;
  else if (templates.isError)
    picker = <ApiErrorView error={templates.error} onRetry={() => void templates.refetch()} />;
  else if ((templates.data ?? []).length === 0)
    picker = (
      <p role="status" className="text-sm text-muted-foreground">
        No templates yet. The owner creates templates on the Permission templates page.
      </p>
    );
  else
    picker = (
      <div className="space-y-2">
        <Label htmlFor="apply-template-select">Template</Label>
        <Select
          id="apply-template-select"
          value={templateId}
          onChange={(event) => changed(() => setTemplateId(event.target.value))}
        >
          <option value="">Choose a template</option>
          {(templates.data ?? []).map((template) => (
            <option key={template.id} value={template.id}>
              {template.name}
            </option>
          ))}
        </Select>
      </div>
    );

  return (
    <div className="space-y-5">
      {picker}
      <ApplyModeField
        mode={mode}
        onModeChange={(next) => changed(() => setMode(next))}
        confirmed={confirmed}
        onConfirmedChange={(on) => changed(() => setConfirmed(on))}
      />
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {!review ? (
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void onReview()} disabled={!canReview}>
            {previewMutation.isPending ? "Checking..." : "Review changes"}
          </Button>
        </div>
      ) : (
        <>
          <ReviewPanel
            response={review}
            reason={reason}
            onReasonChange={setReason}
            canSave={canApply}
            saving={applyMutation.isPending}
            onSave={() => void onApply()}
            submitLabel={chosen ? `Apply ${chosen.name}` : "Apply template"}
            savingLabel="Applying..."
          />
          <div className="flex justify-end">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
