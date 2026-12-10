import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type CrmHandoverPreview,
  type CrmHandoverRequest,
  type CrmHandoverResult,
  type HandoverType,
  type OwnerCandidate,
} from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { customersApi, type PageOf } from "@/features/customers/api/customers-api";
import { OwnerCandidatePicker } from "@/features/customers/components/owner-candidate-picker";
import { customerKeys } from "@/features/customers/query-keys";
import { dashboardKeys } from "@/features/dashboard/api/dashboard-keys";
import { enquiriesApi } from "@/features/enquiries/api/enquiries-api";
import { enquiryKeys } from "@/features/enquiries/query-keys";
import { tasksApi } from "@/features/tasks/api/tasks-api";
import { taskKeys } from "@/features/tasks/query-keys";
import { adminApi } from "../../api/admin-api";
import { adminKeys } from "../../query-keys";
import {
  buildHandoverRequest,
  candidateKey,
  countOf,
  countText,
  describeHandoverResult,
  emptyIssues,
  HANDOVER_TYPE_HINTS,
  HANDOVER_TYPE_LABELS,
  mapHandoverError,
  presentTypes,
  REASON_HELP,
  type HandoverDraft,
  type HandoverErrorView,
  type HandoverIssues,
} from "./handover-model";

const PICKER_LABEL: Record<HandoverType, string> = {
  customers: "New owner",
  enquiries: "New owner",
  tasks: "New assignee",
};

/** The server's candidate list for each type (the same eligibility rules as the single transfers). */
const CANDIDATES: Record<
  HandoverType,
  (q: string, page: number, signal: AbortSignal) => Promise<PageOf<OwnerCandidate>>
> = {
  customers: (q, page, signal) => customersApi.ownerCandidates(q, page, signal),
  enquiries: (q, page, signal) => enquiriesApi.ownerCandidates(q, page, signal),
  tasks: (q, page, signal) => tasksApi.assigneeCandidates(q, page, signal),
};

export interface CrmHandoverFormProps {
  employeeId: string;
  onCancel: () => void;
  /** Called after a successful handover with the result line for the employee page. */
  onDone: (summary: string) => void;
}

/** Loads the preview (only the types the caller may move are in it), then shows the wizard. */
export function CrmHandoverForm({ employeeId, onCancel, onDone }: CrmHandoverFormProps) {
  const preview = useQuery({
    queryKey: adminKeys.crmHandover(employeeId),
    queryFn: ({ signal }) => adminApi.getCrmHandoverPreview(employeeId, signal),
  });

  if (preview.isPending) return <LoadingState label="Loading CRM work" />;
  if (preview.isError) {
    return <ApiErrorView error={preview.error} onRetry={() => void preview.refetch()} />;
  }
  return (
    <HandoverFields
      employeeId={employeeId}
      preview={preview.data}
      onCancel={onCancel}
      onDone={onDone}
    />
  );
}

function defaultDraft(preview: CrmHandoverPreview): HandoverDraft {
  const selected: HandoverDraft["selected"] = {};
  for (const type of presentTypes(preview)) selected[type] = countOf(preview, type) > 0;
  return { selected, targets: {}, reason: "" };
}

function HandoverFields({
  employeeId,
  preview,
  onCancel,
  onDone,
}: {
  employeeId: string;
  preview: CrmHandoverPreview;
  onCancel: () => void;
  onDone: (summary: string) => void;
}) {
  const queryClient = useQueryClient();
  const reasonId = useId();
  const reasonHelpId = `${reasonId}-help`;
  const reasonErrorId = `${reasonId}-error`;
  const [draft, setDraft] = useState<HandoverDraft>(() => defaultDraft(preview));
  const [issues, setIssues] = useState<HandoverIssues>(emptyIssues);
  const [serverIssues, setServerIssues] = useState<HandoverErrorView>({ types: {} });
  const types = presentTypes(preview);
  const withWork = types.filter((type) => countOf(preview, type) > 0);

  const handover = useMutation({
    mutationFn: (request: CrmHandoverRequest) => adminApi.handOverCrm(employeeId, request),
    onSuccess: (result: CrmHandoverResult) => {
      void queryClient.invalidateQueries({ queryKey: customerKeys.all });
      void queryClient.invalidateQueries({ queryKey: enquiryKeys.all });
      void queryClient.invalidateQueries({ queryKey: taskKeys.all });
      void queryClient.invalidateQueries({ queryKey: dashboardKeys.summary });
      void queryClient.invalidateQueries({ queryKey: adminKeys.crmHandover(employeeId) });
      onDone(describeHandoverResult(result));
    },
    onError: (error) => setServerIssues(mapHandoverError(error)),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setServerIssues({ types: {} });
    const { request, issues: next } = buildHandoverRequest(preview, draft);
    setIssues(next);
    if (request) handover.mutate(request);
  }

  const reasonError = issues.reason;
  const formError = issues.form ?? serverIssues.form;

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      {types.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          No CRM work can be handed over with your permissions.
        </p>
      ) : withWork.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          This employee has no customers, enquiries or open follow-ups to hand over.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          Choose who takes over each kind of work. Each kind can go to a different employee.
        </p>
      )}

      {types.map((type) => (
        <HandoverTypeRow
          key={type}
          type={type}
          count={countOf(preview, type)}
          selected={draft.selected[type] ?? false}
          target={draft.targets[type]}
          error={issues.types[type] ?? serverIssues.types[type]}
          disabled={handover.isPending}
          onSelect={(checked) =>
            setDraft((prev) => ({ ...prev, selected: { ...prev.selected, [type]: checked } }))
          }
          onTarget={(next) => {
            setDraft((prev) => ({ ...prev, targets: { ...prev.targets, [type]: next } }));
            setIssues((prev) => ({ ...prev, types: { ...prev.types, [type]: undefined } }));
          }}
        />
      ))}

      <div className="space-y-2">
        <Label htmlFor={reasonId}>Reason</Label>
        <Textarea
          id={reasonId}
          maxLength={500}
          value={draft.reason}
          disabled={handover.isPending}
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={reasonError ? `${reasonHelpId} ${reasonErrorId}` : reasonHelpId}
          onChange={(event) => setDraft((prev) => ({ ...prev, reason: event.target.value }))}
        />
        <p id={reasonHelpId} className="text-xs text-muted-foreground">
          {REASON_HELP}
        </p>
        <FieldError id={reasonErrorId} message={reasonError} />
      </div>

      {formError ? (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      ) : null}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={handover.isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={handover.isPending || withWork.length === 0}>
          {handover.isPending ? "Handing over..." : "Hand over"}
        </Button>
      </div>
    </form>
  );
}

function HandoverTypeRow({
  type,
  count,
  selected,
  target,
  error,
  disabled,
  onSelect,
  onTarget,
}: {
  type: HandoverType;
  count: number;
  selected: boolean;
  target: OwnerCandidate | undefined;
  error: string | undefined;
  disabled: boolean;
  onSelect: (checked: boolean) => void;
  onTarget: (next: OwnerCandidate | undefined) => void;
}) {
  const inputId = useId();
  const { plural } = HANDOVER_TYPE_LABELS[type];
  const hasWork = count > 0;
  return (
    <div className="space-y-3 rounded-md border border-border bg-surface p-4">
      <label htmlFor={inputId} className="flex items-start gap-2 text-sm">
        <input
          id={inputId}
          type="checkbox"
          className="mt-1 h-4 w-4 accent-accent focus-visible:outline-2 focus-visible:outline-ring"
          checked={hasWork && selected}
          disabled={!hasWork || disabled}
          onChange={(event) => onSelect(event.target.checked)}
        />
        <span>
          <span className="block font-medium text-foreground">
            {hasWork
              ? `Hand over ${countText(count, type)}`
              : `${HANDOVER_TYPE_LABELS[type].title}: none`}
          </span>
          <span className="block text-xs text-muted-foreground">{HANDOVER_TYPE_HINTS[type]}</span>
        </span>
      </label>
      {hasWork && selected ? (
        <OwnerCandidatePicker
          label={PICKER_LABEL[type]}
          recordLabel={`these ${plural}`}
          value={target}
          onChange={onTarget}
          load={(q, page, signal) => CANDIDATES[type](q, page, signal)}
          queryKeyFor={(q) => candidateKey(type, q)}
          error={error}
        />
      ) : error ? (
        <FieldError id={`${inputId}-error`} message={error} />
      ) : null}
    </div>
  );
}
