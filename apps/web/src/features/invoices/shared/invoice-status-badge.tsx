import { Badge, type BadgeTone } from "@/components/ui/badge";
import { INVOICE_STATUS_LABELS } from "../labels";
import type { InvoiceStatus } from "../api/invoices-api";

const TONES: Record<InvoiceStatus, BadgeTone> = {
  ISSUED: "info",
  PARTIALLY_CREDITED: "warning",
  CREDITED: "neutral",
};

/** The server's status as a badge, plus a "Draft" badge while the invoice is a draft. */
export function InvoiceStatusBadge({ status, draft }: { status: InvoiceStatus; draft: boolean }) {
  return (
    <span className="inline-flex flex-wrap gap-2">
      <Badge tone={TONES[status]}>{INVOICE_STATUS_LABELS[status]}</Badge>
      {draft ? <Badge tone="warning">Draft</Badge> : null}
    </span>
  );
}
