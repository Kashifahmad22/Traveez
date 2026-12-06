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
import { AccessChangeActions, type AccessActionKind } from "./access-change-actions";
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

type ConflictSource = "edit" | AccessActionKind;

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
  /**
   * The single conflict state for this employee's access: from a manual save or review ("edit"), or from
   * a template/copy operation. AccessEditor alone owns the baseline, its version and this state.
   */
  const [conflict, setConflict] = useState<ConflictSource | undefined>();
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
    setConflict(undefined);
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
        setConflict("edit");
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
      setConflict(undefined);
      setNotice("Access saved.");
    } catch (failure) {
      setReview(undefined);
      if (failure instanceof ApiError && failure.code === "VERSION_CONFLICT") {
        setConflict("edit");
      } else {
        setError(saveErrorMessage(failure));
      }
    }
  }

  /**
   * Reads the latest access for conflict recovery. The request is made outside the shared query so a
   * failure cannot put the Access tab into its error state (which would unmount this editor and lose
   * unsaved edits); the cache is updated only with a successful response.
   */
  async function fetchLatest(): Promise<EmployeeAccessConfig | undefined> {
    setRefreshing(true);
    try {
      const latest = await adminApi.getAccess(employeeId);
      queryClient.setQueryData(adminKeys.access(employeeId), latest);
      return latest;
    } catch (failure) {
      setError(`Could not load the latest access. ${mutationErrorMessage(failure)}`);
      return undefined;
    } finally {
      setRefreshing(false);
    }
  }

  /**
   * Replaces the baseline, its permissionsVersion and the draft with the freshly loaded access. This is
   * explicit (not left to the "follow the server" rule), so a stale baseline is never kept. If the fetch
   * fails, the conflict stays open and nothing is replaced.
   */
  async function onReloadLatest() {
    const source = conflict;
    const latest = await fetchLatest();
    if (!latest) return;
    setState(initialEditorState(latest));
    setReview(undefined);
    setReason("");
    setConflict(undefined);
    setError(undefined);
    setNotice(
      source === "template"
        ? "Latest access loaded. The template was not applied: apply it again to review it against this access."
        : source === "copy"
          ? "Latest access loaded. Nothing was copied: copy again to review it against this access."
          : "Latest access loaded.",
    );
  }

  async function onKeepAndReview() {
    const latest = await fetchLatest();
    if (!latest) return;
    setState((prev) => rebaseEdits(prev, latest));
    setReview(undefined);
    setConflict(undefined);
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
          kind={conflict}
          busy={refreshing}
          hasEdits={dirty}
          onReload={() => void onReloadLatest()}
          onKeepAndReview={dirty ? () => void onKeepAndReview() : undefined}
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
          baseVersion={state.baseVersion}
          dirty={dirty}
          blocked={conflict !== undefined}
          onApplied={onActionApplied}
          onConflict={(kind) => {
            setReview(undefined);
            setNotice(undefined);
            setConflict(kind);
          }}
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
