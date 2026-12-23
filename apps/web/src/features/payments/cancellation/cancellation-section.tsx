import type { CancellationSettlement } from "@ghar/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format-date";
import { CANCELLATION_STATUS_LABELS, CANCELLATION_STATUS_TONES } from "../labels";
import { formatPaiseInr, isPositivePaise } from "../money";

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium tabular-nums text-foreground">{value}</dd>
    </div>
  );
}

export interface CancellationSectionProps {
  cancellation: CancellationSettlement | null;
  canSettle: boolean;
  onRecord: () => void;
}

/**
 * The cancellation settlement of a CANCELLED booking (FIN-006, D-094). Every figure, the status and the revision
 * are the server's; nothing here computes what is kept or owed.
 */
export function CancellationSection({
  cancellation,
  canSettle,
  onRecord,
}: CancellationSectionProps) {
  return (
    <section
      aria-labelledby="cancellation-heading"
      className="space-y-3 rounded-md border border-border p-4"
    >
      <h3 id="cancellation-heading" className="text-base font-semibold text-foreground">
        Cancellation settlement
      </h3>

      {cancellation === null ? (
        <>
          <p className="text-sm text-muted-foreground">No cancellation charge recorded yet.</p>
          {canSettle ? (
            <Button type="button" variant="outline" onClick={onRecord}>
              Record cancellation charge
            </Button>
          ) : null}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={CANCELLATION_STATUS_TONES[cancellation.status]}>
              {CANCELLATION_STATUS_LABELS[cancellation.status]}
            </Badge>
          </div>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
            <Figure label="Cancellation charge" value={formatPaiseInr(cancellation.chargePaise)} />
            <Figure label="Kept from payments" value={formatPaiseInr(cancellation.retainedPaise)} />
            <Figure label="Refund due" value={formatPaiseInr(cancellation.refundDuePaise)} />
            {isPositivePaise(cancellation.chargeDuePaise) ? (
              <Figure
                label="Still owed by customer"
                value={formatPaiseInr(cancellation.chargeDuePaise)}
              />
            ) : null}
          </dl>
          <p className="text-xs text-muted-foreground">
            Revision {cancellation.revision} · {cancellation.reason} · {cancellation.setBy.name},{" "}
            {formatDate(cancellation.setAt)}
          </p>
          {canSettle ? (
            <Button type="button" variant="outline" onClick={onRecord}>
              Change cancellation charge
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}
