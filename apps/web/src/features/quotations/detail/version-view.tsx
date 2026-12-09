import type { QuotationVersion } from "@ghar/contracts";
import type { ReactNode } from "react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { formatCalendarDate, formatDateTime } from "@/lib/format-date";
import { APPROVAL_REASON_LABELS, QUOTATION_STATE_LABELS } from "../labels";
import { PricingTable } from "./pricing-table";

const NOT_SET = "Not set";

export const STATE_TONE: Record<QuotationVersion["state"], BadgeTone> = {
  DRAFT: "neutral",
  PENDING_APPROVAL: "warning",
  APPROVED: "success",
  REJECTED: "danger",
};

export function StateBadge({ state }: { state: QuotationVersion["state"] }) {
  return <Badge tone={STATE_TONE[state]}>{QUOTATION_STATE_LABELS[state]}</Badge>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm text-foreground">{children}</dd>
    </div>
  );
}

function TextBlock({ label, text }: { label: string; text: string | null }) {
  return (
    <Field label={label}>
      {text ? (
        <span className="whitespace-pre-line">{text}</span>
      ) : (
        <span className="text-muted-foreground">{NOT_SET}</span>
      )}
    </Field>
  );
}

function ListBlock({ label, items }: { label: string; items: string[] }) {
  return (
    <Field label={label}>
      {items.length === 0 ? (
        <span className="text-muted-foreground">{NOT_SET}</span>
      ) : (
        <ul className="list-inside list-disc space-y-0.5">
          {items.map((item, i) => (
            <li key={`${i}-${item}`}>{item}</li>
          ))}
        </ul>
      )}
    </Field>
  );
}

/**
 * One version, read-only: its state and dates, approval reasons, customer-facing content, and pricing
 * (SALES or COSTING, by the audience the API chose). Nothing here is computed in the browser.
 */
export function VersionView({ version }: { version: QuotationVersion }) {
  return (
    <section aria-labelledby="version-view-heading" className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="version-view-heading" className="text-lg font-semibold text-foreground">
          Version {version.versionNo}
        </h2>
        <StateBadge state={version.state} />
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Field label="Quote date">
          {version.quoteDate ? formatCalendarDate(version.quoteDate) : NOT_SET}
        </Field>
        <Field label="Created">{formatDateTime(version.createdAt)}</Field>
        <Field label="Finalised">
          {version.finalizedAt ? formatDateTime(version.finalizedAt) : "Not finalised"}
        </Field>
        <Field label="Decided">
          {version.decidedAt ? formatDateTime(version.decidedAt) : "Not decided"}
        </Field>
        <Field label="Valid until">
          {version.validUntil ? formatCalendarDate(version.validUntil) : "No validity date"}
        </Field>
      </dl>
      {version.approvalReasons.length > 0 ? (
        <div className="space-y-1 rounded-md border border-amber-200 bg-amber-50 p-3">
          <h3 className="text-sm font-medium text-amber-900">Needs approval because</h3>
          <ul className="list-inside list-disc text-sm text-amber-900">
            {version.approvalReasons.map((reason) => (
              <li key={reason}>{APPROVAL_REASON_LABELS[reason] ?? reason}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {version.decisionComment ? (
        <p className="text-sm text-foreground">
          <span className="font-medium">Decision comment:</span> {version.decisionComment}
        </p>
      ) : null}
      <PricingTable version={version} />
      <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
        <ListBlock label="Inclusions" items={version.inclusions} />
        <ListBlock label="Exclusions" items={version.exclusions} />
        <TextBlock label="Terms" text={version.termsText} />
        <TextBlock label="Payment terms" text={version.paymentTermsText} />
        <TextBlock label="Notes to customer" text={version.notesToCustomer} />
      </dl>
      <div className="space-y-2">
        <h3 className="text-sm font-medium text-foreground">Lines</h3>
        <ul className="divide-y divide-border rounded-md border border-border bg-surface">
          {version.lines.map((line) => (
            <li
              key={line.id}
              className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
            >
              <span className="text-foreground">{line.description}</span>
              <span className="text-muted-foreground">
                Qty {line.quantity} · {line.priced ? "Priced" : "Not priced"}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
