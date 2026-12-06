import { useId } from "react";

export interface SwitchProps {
  label: string;
  description?: string | undefined;
  checked: boolean;
  disabled?: boolean;
  changed?: boolean;
  onCheckedChange: (checked: boolean) => void;
}

/** Native checkbox exposed as role=switch. Keyboard: Space toggles. */
export function Switch({
  label,
  description,
  checked,
  disabled,
  changed,
  onCheckedChange,
}: SwitchProps) {
  const id = useId();
  const descriptionId = `${id}-desc`;
  return (
    <div className="flex items-start gap-3 py-2">
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        aria-describedby={description ? descriptionId : undefined}
        onChange={(event) => onCheckedChange(event.target.checked)}
        className="mt-1 h-4 w-4 accent-accent focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
      />
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          {label}
        </label>
        {changed ? (
          <span className="ml-2 inline-flex items-center gap-1 text-xs text-accent">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent" />
            <span>Changed</span>
          </span>
        ) : null}
        {description ? (
          <p id={descriptionId} className="text-xs text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
    </div>
  );
}
