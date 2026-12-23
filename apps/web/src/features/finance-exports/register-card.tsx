import { Button } from "@/components/ui/button";
import type { FinanceRegister } from "@ghar/contracts";
import { REGISTER_COPY } from "./registers";

export type RegisterStatus =
  { tone: "pending" } | { tone: "success"; text: string } | { tone: "danger"; text: string };

export interface RegisterCardProps {
  register: FinanceRegister;
  status: RegisterStatus | undefined;
  onDownload: (register: FinanceRegister) => void;
}

/** One downloadable register: heading, one line of description, and the download button. */
export function RegisterCard({ register, status, onDownload }: RegisterCardProps) {
  const copy = REGISTER_COPY[register];
  const pending = status?.tone === "pending";
  const headingId = `register-${register}-heading`;
  const descriptionId = `register-${register}-description`;
  return (
    <section
      aria-labelledby={headingId}
      aria-describedby={descriptionId}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="space-y-1">
        <h2 id={headingId} className="text-lg font-semibold text-foreground">
          {copy.title}
        </h2>
        <p id={descriptionId} className="text-sm text-muted-foreground">
          {copy.description}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="outline"
          onClick={() => onDownload(register)}
          disabled={pending}
          aria-busy={pending || undefined}
        >
          {pending ? "Preparing…" : `Download ${copy.name} CSV`}
        </Button>
        {status && status.tone !== "pending" ? (
          <p
            role={status.tone === "danger" ? "alert" : "status"}
            className={status.tone === "danger" ? "text-sm text-danger" : "text-sm text-success"}
          >
            {status.text}
          </p>
        ) : null}
      </div>
    </section>
  );
}
