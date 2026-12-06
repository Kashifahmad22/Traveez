import { SCOPES, type Action, type Module, type Scope } from "@ghar/contracts";
import { Select } from "@/components/ui/select";
import { ACTION_LABELS, MODULE_LABELS, SCOPE_HELP, SCOPE_LABELS, grantKey } from "./access-model";
import { isCellChanged, type EditorState } from "./editor-state";

function isScope(value: string): value is Scope {
  return (SCOPES as readonly string[]).includes(value);
}

/**
 * One module × action cell. Invalid pairs never reach this component (the grid renders a muted dash),
 * so every select here is a real, grantable permission.
 */
export function ScopeSelect({
  state,
  module,
  action,
  editable,
  onScopeChange,
}: {
  state: EditorState;
  module: Module;
  action: Action;
  editable: boolean;
  onScopeChange: (module: Module, action: Action, scope: Scope | null) => void;
}) {
  const scope = state.draft.grants.get(grantKey(module, action)) ?? null;
  const changed = isCellChanged(state, module, action);
  const label = `${MODULE_LABELS[module]}, ${ACTION_LABELS[action]}`;
  return (
    <span className="inline-flex items-center gap-1.5">
      <Select
        aria-label={label}
        disabled={!editable}
        value={scope ?? ""}
        className={changed ? "border-accent font-medium" : undefined}
        onChange={(event) => {
          const next = event.target.value;
          onScopeChange(module, action, isScope(next) ? next : null);
        }}
      >
        <option value="">No access</option>
        {SCOPES.map((option) => (
          <option key={option} value={option} title={SCOPE_HELP[option]}>
            {SCOPE_LABELS[option]}
          </option>
        ))}
      </Select>
      {changed ? (
        <span className="inline-flex items-center text-xs text-accent">
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent" />
          <span className="sr-only">changed</span>
        </span>
      ) : null}
    </span>
  );
}
