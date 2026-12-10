import type { AssignmentHistoryItem } from "@ghar/contracts";

type AssignmentRole = NonNullable<AssignmentHistoryItem["role"]>;

/** Labels for one row's period. Owner periods have no role; shared-access periods show their role. */
export const ASSIGNMENT_ROLE_LABELS: Record<AssignmentRole, string> = {
  PRIMARY: "Assigned (primary)",
  SECONDARY: "Shared access (secondary)",
  OPS: "Shared access (ops)",
};

export function periodLabel(item: Pick<AssignmentHistoryItem, "kind" | "role">): string {
  if (item.kind === "OWNER" || item.role === null) return "Owner";
  return ASSIGNMENT_ROLE_LABELS[item.role];
}

/** Who started the period. The API sends null for the creation and for system changes. */
export function changedByLabel(item: Pick<AssignmentHistoryItem, "changedBy">): string {
  return item.changedBy ? item.changedBy.name : "System";
}
