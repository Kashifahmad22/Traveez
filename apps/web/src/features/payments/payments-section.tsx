import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { BookingPayments } from "@ghar/contracts";
import { useEffect, useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { ME_QUERY_KEY } from "@/features/auth/me-query";
import { isApiError } from "@/lib/api/errors";
import { paymentsApi } from "./api/payments-api";
import { ConfirmPaymentDialog } from "./confirm/confirm-payment-dialog";
import { FailPaymentDialog } from "./confirm/fail-payment-dialog";
import { CancellationDialog } from "./cancellation/cancellation-dialog";
import { CancellationSection } from "./cancellation/cancellation-section";
import { PaymentHistory, type PaymentAction } from "./payment-history";
import { PaymentSummary } from "./payment-summary";
import { paymentKeys } from "./query-keys";
import { RecordPaymentDialog } from "./record/record-payment-dialog";
import { RefundPaymentDialog } from "./refund/refund-payment-dialog";

type OpenDialog = { kind: "record" } | { kind: "cancellation" } | PaymentAction | null;

/**
 * The Payments section of a booking (FIN-001, D-079). The parent renders it only when the caller has finance.view
 * and sensitive.customer_payments, so no /payments request is made otherwise. Every figure is the API's; the buttons
 * follow the server's canRecord / canReturn flags, and nothing here adds or subtracts money.
 */
export function PaymentsSection({ bookingId }: { bookingId: string }) {
  const query = useQuery({
    queryKey: paymentKeys.booking(bookingId),
    queryFn: ({ signal }) => paymentsApi.list(bookingId, signal),
  });
  const refused = isApiError(query.error) && query.error.status === 403;

  return (
    <section aria-labelledby="payments-heading" className="space-y-4">
      <h2 id="payments-heading" className="text-lg font-semibold text-foreground">
        Payments
      </h2>
      {query.isPending ? <LoadingState label="Loading payments" /> : null}
      {refused ? <RefusedNote /> : null}
      {query.isError && !refused ? (
        <ApiErrorView error={query.error} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data ? <PaymentsBody bookingId={bookingId} data={query.data} /> : null}
    </section>
  );
}

/**
 * The server refused the ledger (permissions changed since the page loaded). A quiet note, not an alert, and the
 * grants are re-read so the rest of the app follows the new permissions.
 */
function RefusedNote() {
  const queryClient = useQueryClient();
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
  }, [queryClient]);
  return (
    <p className="text-sm text-muted-foreground">
      You do not have permission to see payments on this booking.
    </p>
  );
}

function PaymentsBody({ bookingId, data }: { bookingId: string; data: BookingPayments }) {
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const cancelled = data.bookingStatus === "CANCELLED";
  const canRecord = data.canRecord && !cancelled;
  const close = () => setDialog(null);

  return (
    <div className="space-y-6">
      {cancelled ? (
        <p role="status" className="rounded-md bg-muted p-3 text-sm text-foreground">
          Booking cancelled — no balance due.
        </p>
      ) : null}

      <PaymentSummary summary={data.summary} />

      {cancelled ? (
        <div className="space-y-3">
          <CancellationSection
            cancellation={data.cancellation}
            canSettle={data.canSettleCancellation}
            onRecord={() => {
              setNotice(null);
              setDialog({ kind: "cancellation" });
            }}
          />
          {notice ? (
            <p role="status" className="text-sm text-foreground">
              {notice}
            </p>
          ) : null}
        </div>
      ) : null}

      {canRecord ? (
        <div>
          <Button type="button" onClick={() => setDialog({ kind: "record" })}>
            Record payment
          </Button>
        </div>
      ) : null}

      <PaymentHistory
        payments={data.payments}
        canRecord={data.canRecord}
        canReturn={data.canReturn}
        onAction={setDialog}
      />

      {dialog?.kind === "record" ? (
        <RecordPaymentDialog
          bookingId={bookingId}
          bookingNumber={data.bookingNumber}
          mayCollectTcs={data.summary.tcs !== null || data.payments.length === 0}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "confirm" ? (
        <ConfirmPaymentDialog bookingId={bookingId} payment={dialog.payment} onClose={close} />
      ) : null}
      {dialog?.kind === "fail" ? (
        <FailPaymentDialog bookingId={bookingId} payment={dialog.payment} onClose={close} />
      ) : null}
      {dialog?.kind === "cancellation" ? (
        <CancellationDialog
          bookingId={bookingId}
          cancellation={data.cancellation}
          onClose={close}
          onSaved={() => {
            setDialog(null);
            setNotice("Cancellation charge saved.");
          }}
        />
      ) : null}
      {dialog?.kind === "return" ? (
        <RefundPaymentDialog
          bookingId={bookingId}
          payment={dialog.payment}
          cancellation={data.cancellation}
          onClose={close}
        />
      ) : null}
    </div>
  );
}
