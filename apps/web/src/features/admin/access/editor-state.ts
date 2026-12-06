import {
  SENSITIVE_PERMISSIONS,
  MODULES,
  type EmployeeAccessConfig,
  type Action,
  type Module,
  type Scope,
  type SensitivePermission,
} from "@ghar/contracts";
import {
  bpsToPercentText,
  draftFrom,
  grantKey,
  moduleActions,
  percentTextToBps,
  snapshotFrom,
  withGrant,
  withSensitive,
  type AccessDraft,
} from "./access-model";

/**
 * Editor state for the Access tab. `baseline` is the server state the draft was loaded from, and
 * `baseVersion` is its permissionsVersion. Every change is a pure function here, so the component only
 * wires events to it and the rules are unit-tested without rendering.
 */
export interface EditorState {
  baseline: AccessDraft;
  baseVersion: number;
  draft: AccessDraft;
  /** The text in the discount box. Only valid text updates `draft.maxDiscountBps`. */
  discountText: string;
}

/** Editor state from any access snapshot (a template or a preset), with no server version attached. */
export function stateFromSnapshot(
  snapshot: Parameters<typeof draftFrom>[0],
  baseVersion = 0,
): EditorState {
  const draft = draftFrom(snapshot);
  return {
    baseline: draft,
    baseVersion,
    draft,
    discountText: bpsToPercentText(draft.maxDiscountBps),
  };
}

export function initialEditorState(config: EmployeeAccessConfig): EditorState {
  const draft = draftFrom(config);
  return {
    baseline: draft,
    baseVersion: config.permissionsVersion,
    draft,
    discountText: bpsToPercentText(draft.maxDiscountBps),
  };
}

export function applyScope(
  state: EditorState,
  module: Module,
  action: Action,
  scope: Scope | null,
): EditorState {
  return { ...state, draft: withGrant(state.draft, module, action, scope) };
}

export function applySensitive(
  state: EditorState,
  key: SensitivePermission,
  on: boolean,
): EditorState {
  return { ...state, draft: withSensitive(state.draft, key, on) };
}

export function applyDiscountText(state: EditorState, text: string): EditorState {
  const bps = percentTextToBps(text);
  return {
    ...state,
    discountText: text,
    draft: bps === undefined ? state.draft : { ...state.draft, maxDiscountBps: bps },
  };
}

/** Throws away every local edit and returns to the loaded state. */
export function discardEdits(state: EditorState): EditorState {
  return {
    ...state,
    draft: state.baseline,
    discountText: bpsToPercentText(state.baseline.maxDiscountBps),
  };
}

export function isCellChanged(state: EditorState, module: Module, action: Action): boolean {
  const key = grantKey(module, action);
  return state.draft.grants.get(key) !== state.baseline.grants.get(key);
}

export function isSensitiveChanged(state: EditorState, key: SensitivePermission): boolean {
  return state.draft.sensitive.has(key) !== state.baseline.sensitive.has(key);
}

export function isDiscountChanged(state: EditorState): boolean {
  return state.draft.maxDiscountBps !== state.baseline.maxDiscountBps;
}

export function changeCount(state: EditorState): number {
  let count = 0;
  for (const module of MODULES) {
    for (const action of moduleActions(module)) {
      if (isCellChanged(state, module, action)) count += 1;
    }
  }
  count += SENSITIVE_PERMISSIONS.filter((key) => isSensitiveChanged(state, key)).length;
  if (isDiscountChanged(state)) count += 1;
  return count;
}

export function isDirty(state: EditorState): boolean {
  return changeCount(state) > 0;
}

/** A clean draft follows the server when the version moves on (for example after a background refetch). */
export function shouldFollowServer(state: EditorState, config: EmployeeAccessConfig): boolean {
  return state.baseVersion !== config.permissionsVersion && !isDirty(state);
}

/**
 * "Keep my changes and review again": start from the latest server state and re-apply only the cells,
 * sensitive keys and discount the user actually changed. The result must be reviewed again.
 */
export function rebaseEdits(state: EditorState, latest: EmployeeAccessConfig): EditorState {
  const base = draftFrom(latest);
  let draft = base;
  for (const module of MODULES) {
    for (const action of moduleActions(module)) {
      if (!isCellChanged(state, module, action)) continue;
      const scope = state.draft.grants.get(grantKey(module, action)) ?? null;
      draft = withGrant(draft, module, action, scope);
    }
  }
  for (const key of SENSITIVE_PERMISSIONS) {
    if (isSensitiveChanged(state, key))
      draft = withSensitive(draft, key, state.draft.sensitive.has(key));
  }
  if (isDiscountChanged(state)) {
    draft = { ...draft, maxDiscountBps: state.draft.maxDiscountBps };
  }
  return {
    baseline: base,
    baseVersion: latest.permissionsVersion,
    draft,
    discountText: bpsToPercentText(draft.maxDiscountBps),
  };
}

/** Stable identity of what would be saved. A review is valid only while this key is unchanged. */
export function snapshotKey(draft: AccessDraft): string {
  return JSON.stringify(snapshotFrom(draft));
}
