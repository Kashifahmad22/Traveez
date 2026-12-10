import {
  crmHandoverRequestSchema,
  HANDOVER_TYPES,
  type CrmHandoverPreview,
  type CrmHandoverRequest,
  type CrmHandoverResult,
  type HandoverType,
  type OwnerCandidate,
} from "@ghar/contracts";
import type { QueryKey } from "@tanstack/react-query";
import { ApiError } from "@/lib/api/errors";
import { mutationErrorMessage } from "../../api-messages";

/**
 * Pure rules of the CRM handover wizard (CRM-6). Labels, request building, result copy and error copy.
 * Nothing here decides who may move what or counts records: the preview and the result are the
 * server's figures, shown as they arrive. The request is checked with the contract schema before sending.
 */

export const HANDOVER_TYPE_LABELS: Record<
  HandoverType,
  { title: string; singular: string; plural: string }
> = {
  customers: { title: "Customers", singular: "customer", plural: "customers" },
  enquiries: { title: "Enquiries", singular: "enquiry", plural: "enquiries" },
  tasks: { title: "Open follow-ups", singular: "open follow-up", plural: "open follow-ups" },
};

export const HANDOVER_TYPE_HINTS: Record<HandoverType, string> = {
  customers: "Customers this employee owns, archived ones included.",
  enquiries: "Enquiries this employee owns, archived and closed ones included.",
  tasks: "Open tasks assigned to this employee, private ones included. Private tasks stay private.",
};

export const REASON_HELP =
  "Required, 5 to 500 characters. It is recorded on each moved record's history.";
export const HANDOVER_TARGET_INVALID_MESSAGE =
  "This person cannot take these records. They must be active, not the employee being handed over, and able to view this type of record.";
export const ASSIGNEE_CANNOT_SEE_MESSAGE =
  "The new follow-up assignee cannot see a customer or enquiry linked to one of these follow-ups, so nothing was moved. Choose someone else for follow-ups, or give access first.";
export const HANDOVER_FORBIDDEN_MESSAGE =
  "You do not have permission to hand over this employee's CRM work. Nothing was moved.";

/** Types the preview lists, in the contract's order. Absent types are not shown at all. */
export function presentTypes(preview: CrmHandoverPreview): HandoverType[] {
  return HANDOVER_TYPES.filter((type) => preview[type] !== undefined);
}

export function countOf(preview: CrmHandoverPreview, type: HandoverType): number {
  return preview[type]?.count ?? 0;
}

/** "1 customer", "3 customers". Only for display of the server's count. */
export function countText(count: number, type: HandoverType): string {
  const { singular, plural } = HANDOVER_TYPE_LABELS[type];
  return `${count} ${count === 1 ? singular : plural}`;
}

export interface HandoverDraft {
  selected: Partial<Record<HandoverType, boolean>>;
  targets: Partial<Record<HandoverType, OwnerCandidate>>;
  reason: string;
}

export interface HandoverIssues {
  types: Partial<Record<HandoverType, string>>;
  reason?: string;
  form?: string;
}

export function emptyIssues(): HandoverIssues {
  return { types: {} };
}

/**
 * Builds the POST body from the draft. A chosen type needs a target; the reason and the "at least one type"
 * rule are the contract's (crmHandoverRequestSchema). Returns the request only when there are no issues.
 */
export function buildHandoverRequest(
  preview: CrmHandoverPreview,
  draft: HandoverDraft,
): { request?: CrmHandoverRequest; issues: HandoverIssues } {
  const issues = emptyIssues();
  const body: Record<string, unknown> = { reason: draft.reason };
  let chosen = 0;
  for (const type of presentTypes(preview)) {
    if (!draft.selected[type]) continue;
    chosen += 1;
    const target = draft.targets[type];
    if (!target) {
      issues.types[type] = `Choose who takes over these ${HANDOVER_TYPE_LABELS[type].plural}.`;
    } else {
      body[type] = { toEmployeeId: target.employeeId };
    }
  }
  if (chosen === 0) issues.form = "Choose at least one type to hand over.";
  if (Object.keys(issues.types).length > 0 || issues.form) return { issues };

  const parsed = crmHandoverRequestSchema.safeParse(body);
  if (parsed.success) return { request: parsed.data, issues };
  for (const issue of parsed.error.issues) {
    if (issue.path[0] === "reason") issues.reason = "Give a reason of 5 to 500 characters.";
    else issues.form = "Check the details and try again.";
  }
  return { issues };
}

/** One line for the result, from the counts the server returned. Only types it reports are listed. */
export function describeHandoverResult(result: CrmHandoverResult): string {
  const parts: string[] = [];
  for (const type of HANDOVER_TYPES) {
    const moved = result[type]?.moved;
    if (moved !== undefined) parts.push(countText(moved, type));
  }
  return parts.length === 0 ? "Nothing was moved." : `Handed over: ${parts.join(", ")}.`;
}

export interface HandoverErrorView {
  types: Partial<Record<HandoverType, string>>;
  form?: string;
}

/**
 * Maps a failed POST. 422 handover_target_invalid lands on the type it names; assignee_cannot_see_record is
 * a whole-request message; 403 and everything else use the admin area's copy.
 */
export function mapHandoverError(error: unknown): HandoverErrorView {
  const types: Partial<Record<HandoverType, string>> = {};
  if (error instanceof ApiError && error.status === 422) {
    for (const fieldError of error.fieldErrors) {
      if (fieldError.code !== "handover_target_invalid") continue;
      const type = HANDOVER_TYPES.find(
        (t) => fieldError.path === t || fieldError.path.startsWith(`${t}.`),
      );
      if (type) types[type] = HANDOVER_TARGET_INVALID_MESSAGE;
    }
    if (Object.keys(types).length > 0) return { types };
    if (error.fieldErrors.some((f) => f.code === "handover_target_invalid")) {
      return { types, form: HANDOVER_TARGET_INVALID_MESSAGE };
    }
    if (error.fieldErrors.some((f) => f.code === "assignee_cannot_see_record")) {
      return { types, form: ASSIGNEE_CANNOT_SEE_MESSAGE };
    }
  }
  if (error instanceof ApiError && error.status === 403) {
    return { types, form: HANDOVER_FORBIDDEN_MESSAGE };
  }
  return { types, form: mutationErrorMessage(error) };
}

/** TanStack key for the owner picker of one type. Prefix: ["admin", "crm-handover", "candidates"]. */
export function candidateKey(type: HandoverType, q: string): QueryKey {
  return ["admin", "crm-handover", "candidates", type, q];
}
