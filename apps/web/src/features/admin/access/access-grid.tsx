import {
  ACTIONS,
  isValidModuleAction,
  MODULES,
  type Action,
  type Module,
  type Scope,
} from "@ghar/contracts";
import { useMediaQuery } from "@/lib/use-media-query";
import { ACTION_LABELS, grantKey, MODULE_LABELS, moduleActions } from "./access-model";
import type { EditorState } from "./editor-state";
import { ScopeSelect } from "./scope-select";

export interface AccessGridProps {
  state: EditorState;
  editable: boolean;
  onScopeChange: (module: Module, action: Action, scope: Scope | null) => void;
}

/** Desktop: the full module × action matrix. Narrow screens: one collapsible card per module. */
export function AccessGrid(props: AccessGridProps) {
  const wide = useMediaQuery("(min-width: 768px)");
  return wide ? <AccessMatrix {...props} /> : <AccessModuleCards {...props} />;
}

function NotAvailable({ module }: { module: Module }) {
  return (
    <>
      <span aria-hidden="true" className="text-muted-foreground">
        —
      </span>
      <span className="sr-only">Not available for {MODULE_LABELS[module]}</span>
    </>
  );
}

function AccessMatrix({ state, editable, onScopeChange }: AccessGridProps) {
  return (
    <div className="overflow-x-auto rounded-md border border-border bg-surface">
      <table className="w-full min-w-[860px] text-sm">
        <caption className="sr-only">Module permissions by action</caption>
        <thead className="bg-muted text-muted-foreground">
          <tr>
            <th scope="col" className="sticky left-0 z-10 bg-muted px-3 py-2 text-left font-medium">
              Module
            </th>
            {ACTIONS.map((action) => (
              <th key={action} scope="col" className="px-2 py-2 text-center font-medium">
                {ACTION_LABELS[action]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {MODULES.map((module) => (
            <tr key={module} className="border-t border-border">
              <th
                scope="row"
                className="sticky left-0 z-10 bg-surface px-3 py-2 text-left font-medium"
              >
                {MODULE_LABELS[module]}
              </th>
              {ACTIONS.map((action) => (
                <td key={action} className="px-2 py-2 text-center">
                  {isValidModuleAction(module, action) ? (
                    <ScopeSelect
                      state={state}
                      module={module}
                      action={action}
                      editable={editable}
                      onScopeChange={onScopeChange}
                    />
                  ) : (
                    <NotAvailable module={module} />
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AccessModuleCards({ state, editable, onScopeChange }: AccessGridProps) {
  return (
    <ul className="space-y-3" aria-label="Module permissions">
      {MODULES.map((module) => {
        const actions = moduleActions(module);
        const granted = actions.filter((action) =>
          state.draft.grants.has(grantKey(module, action)),
        ).length;
        return (
          <li key={module}>
            <details className="rounded-md border border-border bg-surface">
              <summary className="flex cursor-pointer items-center justify-between gap-2 px-3 py-3 text-sm font-medium">
                <span>{MODULE_LABELS[module]}</span>
                <span className="text-xs font-normal text-muted-foreground">
                  {granted} of {actions.length} granted
                </span>
              </summary>
              <div className="space-y-3 border-t border-border p-3">
                {actions.map((action) => (
                  <div key={action} className="flex items-center justify-between gap-3">
                    <span className="text-sm">{ACTION_LABELS[action]}</span>
                    <ScopeSelect
                      state={state}
                      module={module}
                      action={action}
                      editable={editable}
                      onScopeChange={onScopeChange}
                    />
                  </div>
                ))}
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}
