import { useId } from "react";

export type ApplyMode = "merge" | "replace";

export const REPLACE_CONFIRMATION =
  "I understand this replaces each employee's access with exactly this template";

/** Replace is destructive, so it can be submitted only after the explicit confirmation. */
export function canSubmitMode(mode: ApplyMode, confirmed: boolean): boolean {
  return mode === "merge" || confirmed;
}

const OPTIONS: readonly { value: ApplyMode; label: string; help: string }[] = [
  {
    value: "merge",
    label: "Merge (recommended)",
    help: "Sets the permissions the template defines and its discount limit. Other manual permissions stay. Sensitive data already granted stays.",
  },
  {
    value: "replace",
    label: "Replace",
    help: "Makes access exactly the template. Every other permission and sensitive grant is removed.",
  },
];

/** Merge or replace, with the replace confirmation. Shared by the Access dialog and template re-apply. */
export function ApplyModeField({
  mode,
  onModeChange,
  confirmed,
  onConfirmedChange,
  disabled = false,
}: {
  mode: ApplyMode;
  onModeChange: (mode: ApplyMode) => void;
  confirmed: boolean;
  onConfirmedChange: (confirmed: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <fieldset className="space-y-3" disabled={disabled}>
      <legend className="text-sm font-medium text-foreground">How to apply</legend>
      {OPTIONS.map((option) => (
        <div key={option.value} className="flex items-start gap-3">
          <input
            id={`${id}-${option.value}`}
            type="radio"
            name={`${id}-mode`}
            value={option.value}
            checked={mode === option.value}
            onChange={() => onModeChange(option.value)}
            className="mt-1 h-4 w-4 accent-accent focus-visible:outline-2 focus-visible:outline-ring"
            aria-describedby={`${id}-${option.value}-help`}
          />
          <div className="min-w-0">
            <label htmlFor={`${id}-${option.value}`} className="text-sm font-medium">
              {option.label}
            </label>
            <p id={`${id}-${option.value}-help`} className="text-xs text-muted-foreground">
              {option.help}
            </p>
          </div>
        </div>
      ))}
      {mode === "replace" ? (
        <div role="alert" className="space-y-3 rounded-md border border-danger bg-red-50 p-3">
          <p className="text-sm font-medium text-danger">
            Replace removes access this employee has now that the template does not include.
          </p>
          <div className="flex items-start gap-3">
            <input
              id={`${id}-confirm`}
              type="checkbox"
              checked={confirmed}
              onChange={(event) => onConfirmedChange(event.target.checked)}
              className="mt-1 h-4 w-4 accent-danger focus-visible:outline-2 focus-visible:outline-ring"
            />
            <label htmlFor={`${id}-confirm`} className="text-sm text-foreground">
              {REPLACE_CONFIRMATION}
            </label>
          </div>
        </div>
      ) : null}
    </fieldset>
  );
}
