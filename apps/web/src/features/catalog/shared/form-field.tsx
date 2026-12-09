import { useId, type ReactNode } from "react";
import type { UseFormRegisterReturn } from "react-hook-form";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** `aria-invalid` and `aria-describedby` for a control, so its error and hint are read out. */
export function controlProps(id: string, error: string | undefined, hasHint: boolean) {
  const describedBy = [hasHint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ");
  return {
    "aria-invalid": error ? (true as const) : undefined,
    "aria-describedby": describedBy || undefined,
  };
}

/** A label, its control, an optional hint and the field's error. */
export function Field({
  id,
  label,
  error,
  hint,
  required = false,
  wide = false,
  children,
}: {
  id: string;
  label: string;
  error: string | undefined;
  hint?: string | undefined;
  required?: boolean | undefined;
  wide?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <div className={wide ? "space-y-2 sm:col-span-2" : "space-y-2"}>
      <Label htmlFor={id}>
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
      </Label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

/** A labelled text input wired to react-hook-form. */
export function TextField({
  id,
  label,
  error,
  hint,
  register,
  required,
  wide,
  type,
  inputMode,
  maxLength,
  placeholder,
}: {
  id: string;
  label: string;
  error: string | undefined;
  hint?: string;
  register: UseFormRegisterReturn;
  required?: boolean;
  wide?: boolean;
  type?: string;
  inputMode?: "text" | "tel" | "numeric" | "email";
  maxLength?: number;
  placeholder?: string;
}) {
  return (
    <Field id={id} label={label} error={error} hint={hint} required={required} wide={wide}>
      <Input
        id={id}
        type={type ?? "text"}
        inputMode={inputMode}
        maxLength={maxLength}
        required={required}
        placeholder={placeholder}
        autoComplete="off"
        {...controlProps(id, error, hint !== undefined)}
        {...register}
      />
    </Field>
  );
}

/** A titled group of fields in a two-column grid on wide screens. */
export function FormSection({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="space-y-4 rounded-md border border-border bg-surface p-4"
    >
      <h2 id={headingId} className="text-base font-semibold text-foreground">
        {title}
      </h2>
      {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}
