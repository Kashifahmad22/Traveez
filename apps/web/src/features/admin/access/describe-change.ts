import type { Action, Module, PermissionChange } from "@ghar/contracts";
import {
  ACTION_LABELS,
  SENSITIVE_LABELS,
  bpsToPercentText,
  MODULE_LABELS,
  SCOPE_LABELS,
} from "./access-model";

export interface ChangeSection {
  heading: string;
  items: readonly string[];
}

function cellName(module: Module, action: Action): string {
  return `${MODULE_LABELS[module]} – ${ACTION_LABELS[action]}`;
}

/**
 * Human-readable sections for the server's change summary (the preview's `change`). The UI does not
 * recompute the diff for saving; it only renders what the API reports.
 */
export function describeChange(change: PermissionChange): ChangeSection[] {
  const sections: ChangeSection[] = [];
  if (change.added.length > 0) {
    sections.push({
      heading: "Access added",
      items: change.added.map((g) => `${cellName(g.module, g.action)}: ${SCOPE_LABELS[g.scope]}`),
    });
  }
  if (change.removed.length > 0) {
    sections.push({
      heading: "Access removed",
      items: change.removed.map((g) => cellName(g.module, g.action)),
    });
  }
  if (change.scopeChanged.length > 0) {
    sections.push({
      heading: "Scope changed",
      items: change.scopeChanged.map(
        (c) => `${cellName(c.module, c.action)}: ${SCOPE_LABELS[c.from]} → ${SCOPE_LABELS[c.to]}`,
      ),
    });
  }
  if (change.sensitiveAdded.length > 0) {
    sections.push({
      heading: "Sensitive data added",
      items: change.sensitiveAdded.map((key) => SENSITIVE_LABELS[key].label),
    });
  }
  if (change.sensitiveRemoved.length > 0) {
    sections.push({
      heading: "Sensitive data removed",
      items: change.sensitiveRemoved.map((key) => SENSITIVE_LABELS[key].label),
    });
  }
  if (change.maxDiscountBps) {
    sections.push({
      heading: "Maximum discount",
      items: [
        `${bpsToPercentText(change.maxDiscountBps.from)}% → ${bpsToPercentText(change.maxDiscountBps.to)}%`,
      ],
    });
  }
  return sections;
}
