import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  EmployeeAccessConfig,
  Action,
  Module,
  Scope,
  SensitivePermission,
} from "@ghar/contracts";
import type { updateEmployeeAccessRequestSchema } from "@ghar/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/errors";
import { adminApi, type In as AdminIn } from "../api/admin-api";
import { FORBIDDEN_CHANGE_MESSAGE, fieldErrorsOf, mutationErrorMessage } from "../api-messages";
import { adminKeys } from "../query-keys";
import { AccessChangeActions } from "./access-change-actions";
import { AccessGrid } from "./access-grid";
import { ConflictPanel } from "./conflict-panel";
import { DiscountField } from "./discount-field";
import { percentTextToBps, snapshotFrom } from "./access-model";
import {
  applyDiscountText,
  applyScope,
  applySensitive,
  changeCount,
  discardEdits,
  initialEditorState,
  rebaseEdits,
  shouldFollowServer,
  snapshotKey,
  isDiscountChanged,
  type EditorState,
} from "./editor-state";
import { ReviewPanel, isReasonValid, type AccessPreview } from "./review-panel";
import { SensitivePanel } from "./sensitive-panel";

type UpdateBody = AdminIn<typeof updateEmployeeAccessRequestSchema>;
type Snapshot = ReturnType<typeof snapshotFrom>;

interface ReviewResult {
  key: string;
  response: AccessPreview;
}

export interface AccessEditorProps {
  config: EmployeeAccessConfig;
  employeeName: string;
  /** Cosmetic: the viewer holds employees.edit and is not the employee being viewed. */
  canEdit: boolean;
  readOnlyMessage?: string | undefined;
  templateName?: string | undefined;
}

function saveErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 400 && error.fieldErrors.length > 0) {
    return fieldErrorsOf(error)
      .map((fieldError) => fieldError.message)
      .join(" ");
  }
  if (error instanceof ApiError && error.status === 403) return FORBIDDEN_CHANGE_MESSAGE;
  return mutationErrorMessage(error);
}

/**
 * The Access editor. The grid shows the saved state until the API answers: nothing is applied
 * optimistically. Save is possible only after a review of the current draft, and the save carries the
 * permissions version the draft was loaded from, so a concurrent change is reported, never overwritten.
 */
export function AccessEditor({
  config,
  employeeName,
  canEdit,
  readOnlyMessage,
  templateName,
}: AccessEditorProps) {
  const queryClient = useQueryClient();
  const employeeId = config.employeeId;
  const [state, setState] = useState<EditorState>(() => initialEditorState(config));
  const [review, setReview] = useState<ReviewResult | undefined>();
  const [conflict, setConflict] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();

  // Follow the server only when the draft has nothing to lose. Adjusting state during render (not in an
  // effect) is React's documented pattern for "a prop changed": no extra commit, no cascading render.
  const [syncedConfig, setSyncedConfig] = useState(config);
  if (config !== syncedConfig) {
    setSyncedConfig(config);
    setState((prev) => (shouldFollowServer(prev, config) ? initialEditorState(config) : prev));
  }

  const previewMutation = useMutation({
    mutationFn: (snapshot: Snapshot) =>
      adminApi.previewAccess(employeeId, { source: "explicit", ...snapshot }),
  });
  const saveMutation = useMutation({
    mutationFn: (body: UpdateBody) => adminApi.updateAccess(employeeId, body),
  });

  const draftKey = snapshotKey(state.draft);
  const changes = changeCount(state);
  const dirty = changes > 0;
  const discountValid = percentTextToBps(state.discountText) !== undefined;
  const activeReview = review && review.key === draftKey ? review : undefined;
  const reviewBlocked = activeReview ? activeReview.response.violations.length > 0 : true;
  const reasonOk = isReasonValid(reason);
  const gridEditable = canEdit && !conflict;
  const canReview = gridEditable && dirty && discountValid && !previewMutation.isPending;
  const canSave =
    gridEditable &&
    activeReview !== undefined &&
    !reviewBlocked &&
    reasonOk &&
    !saveMutation.isPending;

  /** Saved access from an apply or copy: adopt it as the new baseline, with no optimistic change before it. */
  function onActionApplied(saved: EmployeeAccessConfig) {
    queryClient.setQueryData(adminKeys.access(employeeId), saved);
    void queryClient.invalidateQueries({ queryKey: adminKeys.accessReview(employeeId) });
    setState(initialEditorState(saved));
    setReview(undefined);
    setConflict(false);
    setError(undefined);
  }

  function edit(update: (prev: EditorState) => EditorState) {
    setState(update);
    setReview(undefined);
    setNotice(undefined);
    setError(undefined);
  }

  async function onReview() {
    setError(undefined);
    setNotice(undefined);
    const key = draftKey;
    const baseVersion = state.baseVersion;
    try {
      const response = await previewMutation.mutateAsync(snapshotFrom(state.draft));
      if (response.currentPermissionsVersion !== baseVersion) {
        setReview(undefined);
        setConflict(true);
        return;
      }
      setReview({ key, response });
    } catch (failure) {
      setReview(undefined);
      setError(mutationErrorMessage(failure));
    }
  }

  async function onSave() {
    if (!activeReview || !canSave) return;
    setError(undefined);
    const body: UpdateBody = {
      ...snapshotFrom(state.draft),
      expectedPermissionsVersion: state.baseVersion,
      reason: reason.trim(),
    };
    try {
      const saved = await saveMutation.mutateAsync(body);
      queryClient.setQueryData(adminKeys.access(employeeId), saved);
      void queryClient.invalidateQueries({ queryKey: adminKeys.employee(employeeId) });
      void queryClient.invalidateQueries({ queryKey: adminKeys.accessReview(employeeId) });
      setState(initialEditorState(saved));
      setReview(undefined);
      setReason("");
      setConflict(false);
      setNotice("Access saved.");
    } catch (failure) {
      setReview(undefined);
      if (failure instanceof ApiError && failure.code === "VERSION_CONFLICT") {
        setConflict(true);
      } else {
        setError(saveErrorMessage(failure));
      }
    }
  }

  async function fetchLatest(): Promise<EmployeeAccessConfig | undefined> {
    setRefreshing(true);
    try {
      return await queryClient.fetchQuery({
        queryKey: adminKeys.access(employeeId),
        queryFn: () => adminApi.getAccess(employeeId),
        staleTime: 0,
      });
    } catch (failure) {
      setError(mutationErrorMessage(failure));
      return undefined;
    } finally {
      setRefreshing(false);
    }
  }

  async function onReloadLatest() {
    const latest = await fetchLatest();
    if (!latest) return;
    setState(initialEditorState(latest));
    setReview(undefined);
    setConflict(false);
    setNotice(undefined);
  }

  async function onKeepAndReview() {
    const latest = await fetchLatest();
    if (!latest) return;
    setState((prev) => rebaseEdits(prev, latest));
    setReview(undefined);
    setConflict(false);
    setNotice("Your changes were kept. Review them again before saving.");
    setError(undefined);
  }

  return (
    <div className="space-y-6">
      {templateName ? (
        <p className="text-sm text-foreground">
          Template applied: {templateName}.{" "}
          <span className="text-muted-foreground">
            Templates are copied presets. Changing a template later does not change this
            employee&apos;s access.
          </span>
        </p>
      ) : null}
      {readOnlyMessage ? <p className="text-sm text-muted-foreground">{readOnlyMessage}</p> : null}
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {conflict ? (
        <ConflictPanel
          busy={refreshing}
          onReload={() => void onReloadLatest()}
          onKeepAndReview={() => void onKeepAndReview()}
        />
      ) : null}

      {canEdit && dirty && !conflict ? (
        <div
          role="region"
          aria-label="Unsaved changes"
          className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-3 rounded-md border border-accent bg-surface p-3 shadow"
        >
          <p className="text-sm font-medium text-foreground">
            {changes} unsaved {changes === 1 ? "change" : "changes"}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setState(discardEdits);
                setReview(undefined);
                setError(undefined);
              }}
            >
              Discard
            </Button>
            <Button onClick={() => void onReview()} disabled={!canReview}>
              {previewMutation.isPending ? "Checking..." : "Review changes"}
            </Button>
          </div>
        </div>
      ) : null}

      {canEdit ? (
        <AccessChangeActions
          employeeId={employeeId}
          employeeName={employeeName}
          config={config}
          dirty={dirty}
          onApplied={onActionApplied}
        />
      ) : null}

      <AccessGrid
        state={state}
        editable={gridEditable}
        onScopeChange={(module: Module, action: Action, scope: Scope | null) =>
          edit((prev) => applyScope(prev, module, action, scope))
        }
      />

      <DiscountField
        text={state.discountText}
        editable={gridEditable}
        changed={isDiscountChanged(state)}
        onChange={(text) => edit((prev) => applyDiscountText(prev, text))}
      />

      <SensitivePanel
        state={state}
        editable={gridEditable}
        onChange={(key: SensitivePermission, on: boolean) =>
          edit((prev) => applySensitive(prev, key, on))
        }
      />

      {activeReview && gridEditable ? (
        <ReviewPanel
          response={activeReview.response}
          reason={reason}
          onReasonChange={setReason}
          canSave={canSave}
          saving={saveMutation.isPending}
          onSave={() => void onSave()}
        />
      ) : null}
    </div>
  );
}
