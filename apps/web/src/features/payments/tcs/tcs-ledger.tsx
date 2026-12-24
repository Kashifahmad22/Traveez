import type { BookingTcsSummary, PaymentTcs } from "@ghar/contracts";
import { Badge } from "@/components/ui/badge";
import {
  receiptsWithoutRuleText,
  TCS_PROVISIONAL_TEXT,
  TCS_SUMMARY_LABEL,
  TCS_SUMMARY_NOTE,
  tcsLedgerText,
} from "./tcs-copy";
import { formatPaiseInr } from "../money";

/** A payment's TCS in the ledger row: "TCS ₹2,000.00 (2%)" or "TCS rule missing", with Provisional while estimated. */
export function PaymentTcsText({ tcs }: { tcs: PaymentTcs }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span>{tcsLedgerText(tcs)}</span>
      {tcs.status === "COLLECTED" && tcs.estimate ? (
        <>
          <Badge tone="info">Provisional</Badge>
          <span className="sr-only">{TCS_PROVISIONAL_TEXT}</span>
        </>
      ) : null}
    </span>
  );
}

/**
 * The TCS figures of the collection summary, shown beside the amounts without changing them: the collected TCS, a
 * warning for receipts without a rule, and Provisional while any figure is an estimate.
 */
export function TcsSummary({ tcs }: { tcs: BookingTcsSummary }) {
  const missing = tcs.receiptsWithoutRule;
  return (
    <section aria-label={TCS_SUMMARY_LABEL} className="space-y-2 rounded-md bg-muted p-3">
      <dl>
        <div className="space-y-1">
          <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            TCS collected (in addition)
          </dt>
          <dd className="text-sm font-medium tabular-nums text-foreground">
            {formatPaiseInr(tcs.collectedPaise)}
          </dd>
          <p className="text-xs text-muted-foreground">{TCS_SUMMARY_NOTE}</p>
        </div>
      </dl>
      {missing > 0 ? (
        <p role="note" className="text-sm font-medium text-amber-900">
          {receiptsWithoutRuleText(missing)}
        </p>
      ) : null}
      {tcs.estimate ? (
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="info">Provisional</Badge>
          <span className="text-xs text-muted-foreground">{TCS_PROVISIONAL_TEXT}</span>
        </div>
      ) : null}
    </section>
  );
}
