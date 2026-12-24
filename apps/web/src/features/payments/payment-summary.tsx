import type { CollectionSummary } from "@ghar/contracts";
import { Badge } from "@/components/ui/badge";
import { COLLECTION_STATUS_LABELS, COLLECTION_STATUS_TONES } from "./labels";
import { formatPaiseInr, isPositivePaise } from "./money";
import { TcsSummary } from "./tcs/tcs-ledger";

function Item({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium tabular-nums text-foreground">{value}</dd>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </div>
  );
}

/**
 * Collection figures exactly as the API returns them. The UI adds, subtracts and compares nothing here: every
 * value (including the status) is shown as sent. Pending is shown only when the server reports an amount.
 */
export function PaymentSummary({ summary }: { summary: CollectionSummary }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">Collection status</span>
        <Badge tone={COLLECTION_STATUS_TONES[summary.status]}>
          {COLLECTION_STATUS_LABELS[summary.status]}
        </Badge>
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
        <Item label="Accepted booking amount" value={formatPaiseInr(summary.totalPaise)} />
        <Item label="Amount received" value={formatPaiseInr(summary.receivedPaise)} />
        {isPositivePaise(summary.pendingPaise) ? (
          <Item
            label="Pending"
            value={formatPaiseInr(summary.pendingPaise)}
            note="Not yet counted as received."
          />
        ) : null}
        <Item label="Refunds" value={formatPaiseInr(summary.refundedPaise)} />
        <Item label="Reversals" value={formatPaiseInr(summary.reversedPaise)} />
        <Item label="Net received" value={formatPaiseInr(summary.netReceivedPaise)} />
        <Item label="Outstanding balance" value={formatPaiseInr(summary.outstandingPaise)} />
      </dl>
      {summary.tcs ? <TcsSummary tcs={summary.tcs} /> : null}
    </div>
  );
}
