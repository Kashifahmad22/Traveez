import type { ReactNode } from "react";

/** Centred card used by every signed-out and pending-sign-in page. */
export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-lg border border-border bg-surface p-6 shadow-sm">
        <p className="text-sm font-semibold tracking-wide text-accent">Ghar Beyond</p>
        <h1 className="mt-1 text-xl font-semibold text-foreground">{title}</h1>
        <div className="mt-4 space-y-4">{children}</div>
      </div>
    </main>
  );
}

/** Announced politely. Used for "why am I on this page" notices. */
export function Notice({ text }: { text: string }) {
  return (
    <p role="status" className="rounded-md bg-muted p-3 text-sm text-foreground">
      {text}
    </p>
  );
}

/** Announced assertively. Used for failed submissions. */
export function FormAlert({ text }: { text: string | undefined }) {
  if (!text) return null;
  return (
    <p role="alert" className="text-sm font-medium text-danger">
      {text}
    </p>
  );
}

/** Inline field error, linked to its input through aria-describedby. */
export function FieldError({ id, text }: { id: string; text: string | undefined }) {
  if (!text) return null;
  return (
    <p id={id} role="alert" className="text-sm text-danger">
      {text}
    </p>
  );
}
