import type { ReactNode } from "react";

/** A titled block of label/value pairs. */
export function DetailSection({
  title,
  note,
  wide = false,
  children,
}: {
  title: string;
  note?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={`space-y-3 rounded-md border border-border bg-surface p-4${wide ? " lg:col-span-2" : ""}`}
    >
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      <dl className="grid gap-3 sm:grid-cols-2">{children}</dl>
    </section>
  );
}

/** One label and value. A missing value reads "Not set", never a blank. */
export function DetailItem({
  label,
  value,
  wide = false,
}: {
  label: string;
  value: string | null | undefined;
  wide?: boolean;
}) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-line text-sm text-foreground">{value ? value : "Not set"}</dd>
    </div>
  );
}
