import { SENSITIVE_PERMISSIONS, type SensitivePermission } from "@ghar/contracts";
import { Switch } from "@/components/ui/switch";
import { SENSITIVE_LABELS } from "./access-model";
import { isSensitiveChanged, type EditorState } from "./editor-state";

export function SensitivePanel({
  state,
  editable,
  onChange,
}: {
  state: EditorState;
  editable: boolean;
  onChange: (key: SensitivePermission, on: boolean) => void;
}) {
  return (
    <section
      aria-labelledby="sensitive-heading"
      className="rounded-md border border-amber-300 bg-amber-50 p-4 text-amber-950"
    >
      <h3 id="sensitive-heading" className="text-base font-semibold">
        Sensitive data access
      </h3>
      <p className="mt-1 text-sm">
        These reveal costs, margins and payments. Grant only what the job needs.
      </p>
      <div className="mt-3 divide-y divide-amber-200">
        {SENSITIVE_PERMISSIONS.map((key) => (
          <Switch
            key={key}
            label={SENSITIVE_LABELS[key].label}
            description={SENSITIVE_LABELS[key].help}
            checked={state.draft.sensitive.has(key)}
            disabled={!editable}
            changed={isSensitiveChanged(state, key)}
            onCheckedChange={(on) => onChange(key, on)}
          />
        ))}
      </div>
    </section>
  );
}
