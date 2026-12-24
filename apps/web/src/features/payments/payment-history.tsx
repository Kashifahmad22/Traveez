import type { Payment, PaymentReturn } from "@ghar/contracts";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatCalendarDate, formatDateTime } from "@/lib/format-date";
import { downloadBlob } from "@/features/quotations/share/pdf-actions";
import { paymentsApi } from "./api/payments-api";
import { paymentMutationMessage } from "./messages";
import { formatPaiseInr, isPositivePaise } from "./money";
import { PaymentTcsText } from "./tcs/tcs-ledger";
import {
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUS_TONES,
  RETURN_KIND_LABELS,
} from "./labels";

/** What a row asks the section to open. The section owns the one dialog that is open at a time. */
export type PaymentAction =
  | { kind: "confirm"; payment: Payment }
  | { kind: "fail"; payment: Payment }
  | { kind: "return"; payment: Payment };

export interface PaymentHistoryProps {
  payments: readonly Payment[];
  canRecord: boolean;
  canReturn: boolean;
  onAction: (action: PaymentAction) => void;
}

/** Oldest first, in the order the server sent it (recordedAt, then id). The list is never re-sorted here. */
export function PaymentHistory({ payments, canRecord, canReturn, onAction }: PaymentHistoryProps) {
  if (payments.length === 0) {
    return <p className="text-sm text-muted-foreground">No payments recorded yet.</p>;
  }
  return (
    <ol aria-label="Payment history" className="space-y-3">
      {payments.map((payment) => (
        <PaymentRow
          key={payment.id}
          payment={payment}
          canRecord={canRecord}
          canReturn={canReturn}
          onAction={onAction}
        />
      ))}
    </ol>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm text-foreground">{children}</dd>
    </div>
  );
}

function PaymentRow({
  payment,
  canRecord,
  canReturn,
  onAction,
}: {
  payment: Payment;
  canRecord: boolean;
  canReturn: boolean;
  onAction: (action: PaymentAction) => void;
}) {
  const isPending = payment.status === "PENDING";
  const isReceived = payment.status === "RECEIVED";
  const showConfirm = canRecord && isPending;
  const showFail = canRecord && isPending;
  const showReceipt = isReceived && payment.receiptNumber !== null;
  const showReturn = canReturn && isReceived && isPositivePaise(payment.refundablePaise);
  const hasActions = showConfirm || showFail || showReceipt || showReturn;

  return (
    <li className="space-y-3 rounded-md border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-foreground">
            {payment.receiptNumber ?? "No receipt yet"}
          </span>
          <Badge tone={PAYMENT_STATUS_TONES[payment.status]}>
            {PAYMENT_STATUS_LABELS[payment.status]}
          </Badge>
        </div>
        <span className="text-sm font-medium tabular-nums text-foreground">
          {formatPaiseInr(payment.amountPaise)}
        </span>
      </div>

      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-3">
        <Field label="Paid on">{formatCalendarDate(payment.paidOn)}</Field>
        {payment.receivedOn ? (
          <Field label="Received on">{formatCalendarDate(payment.receivedOn)}</Field>
        ) : null}
        <Field label="Method">{PAYMENT_METHOD_LABELS[payment.method]}</Field>
        <Field label="Reference">
          {payment.reference ?? <span className="text-muted-foreground">Not given</span>}
        </Field>
        <Field label="Recorded by">
          {payment.recordedBy.name}, {formatDateTime(payment.recordedAt)}
        </Field>
        {payment.confirmedBy && payment.confirmedAt ? (
          <Field label="Confirmed by">
            {payment.confirmedBy.name}, {formatDateTime(payment.confirmedAt)}
          </Field>
        ) : null}
        {payment.status === "FAILED" ? (
          <Field label="Failed">
            {payment.failureReason ?? "No reason given"}
            {payment.failedBy && payment.failedAt ? (
              <span className="block text-xs text-muted-foreground">
                {payment.failedBy.name}, {formatDateTime(payment.failedAt)}
              </span>
            ) : null}
          </Field>
        ) : null}
        {payment.tcs ? (
          <Field label="TCS">
            <PaymentTcsText tcs={payment.tcs} />
          </Field>
        ) : null}
        {payment.note ? <Field label="Note">{payment.note}</Field> : null}
      </dl>

      {payment.returns.length > 0 ? <ReturnList returns={payment.returns} /> : null}

      {hasActions ? (
        <div className="flex flex-wrap gap-2">
          {showConfirm ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onAction({ kind: "confirm", payment })}
            >
              Confirm received
            </Button>
          ) : null}
          {showFail ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onAction({ kind: "fail", payment })}
            >
              Mark failed
            </Button>
          ) : null}
          {showReceipt && payment.receiptNumber ? (
            <ReceiptButton paymentId={payment.id} receiptNumber={payment.receiptNumber} />
          ) : null}
          {showReturn ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onAction({ kind: "return", payment })}
            >
              Refund / reverse
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function ReturnList({ returns }: { returns: readonly PaymentReturn[] }) {
  return (
    <div className="rounded-md bg-muted p-3">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Refunds and reversals
      </p>
      <ul aria-label="Refunds and reversals" className="mt-2 space-y-2">
        {returns.map((item) => (
          <li key={item.id} className="text-sm text-foreground">
            <span className="font-medium">{RETURN_KIND_LABELS[item.kind]}</span>
            {` · ${formatPaiseInr(item.amountPaise)} · `}
            {item.returnedOn
              ? formatCalendarDate(item.returnedOn)
              : formatDateTime(item.recordedAt)}
            {item.method ? ` · ${PAYMENT_METHOD_LABELS[item.method]}` : ""}
            {` · by ${item.recordedBy.name}`}
            <span className="block text-muted-foreground">Reason: {item.reason}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Downloads the receipt PDF through the API client (never a plain link, so the session cookie applies). */
function ReceiptButton({ paymentId, receiptNumber }: { paymentId: string; receiptNumber: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  async function download() {
    setBusy(true);
    setError(undefined);
    try {
      const blob = await paymentsApi.receiptBlob(paymentId);
      downloadBlob(blob, `receipt-${receiptNumber}.pdf`);
    } catch (failure) {
      setError(paymentMutationMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => void download()}
      >
        {busy ? "Preparing receipt..." : "Download receipt"}
      </Button>
      {error ? (
        <p role="alert" className="w-full text-sm text-danger">
          {error}
        </p>
      ) : null}
    </>
  );
}
