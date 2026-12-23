import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import type { SupplierPayment } from "@ghar/contracts";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/states/error-state";
import { LoadingState } from "@/components/states/loading-state";
import { isApiError } from "@/lib/api/errors";
import { supplierBillsApi } from "../api/supplier-bills-api";
import { CancelBillDialog, ReversePaymentDialog } from "../dialogs/reason-dialogs";
import { RecordPaymentDialog } from "../dialogs/record-payment-dialog";
import { billReadMessage } from "../messages";
import { SUPPLIER_BILLS_PATH } from "../paths";
import { supplierBillKeys } from "../query-keys";
import { BillFacts } from "./bill-facts";
import { BillPaymentsTable } from "./bill-payments-table";

type OpenDialog =
  { kind: "pay" } | { kind: "cancel" } | { kind: "reverse"; payment: SupplierPayment };

/** Notice handed over by the page that navigated here (for example "Bill saved."). */
function noticeFromState(state: unknown): string | undefined {
  if (state && typeof state === "object" && "notice" in state) {
    const notice = (state as { notice?: unknown }).notice;
    return typeof notice === "string" ? notice : undefined;
  }
  return undefined;
}

/** One supplier bill: its facts, the actions the server allows, and its payments (FIN-008). */
export function SupplierBillDetailPage() {
  const { billId = "" } = useParams();
  const location = useLocation();
  const [notice, setNotice] = useState<string | undefined>(() => noticeFromState(location.state));
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const query = useQuery({
    queryKey: supplierBillKeys.detail(billId),
    queryFn: ({ signal }) => supplierBillsApi.get(billId, signal),
  });

  const done = (message: string) => () => {
    setDialog(null);
    setNotice(message);
  };

  const bill = query.data;
  const canRetry = !(isApiError(query.error) && query.error.status === 404);
  return (
    <section aria-labelledby="bill-heading" className="space-y-4">
      <Link to={SUPPLIER_BILLS_PATH} className="text-sm text-accent hover:underline">
        Back to supplier bills
      </Link>
      {query.isPending ? <LoadingState label="Loading bill" /> : null}
      {query.isError ? (
        <ErrorState
          message={billReadMessage(query.error, "detail")}
          correlationId={isApiError(query.error) ? query.error.correlationId : undefined}
          {...(canRetry ? { onRetry: () => void query.refetch() } : {})}
        />
      ) : null}
      {bill ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 id="bill-heading" className="text-2xl font-semibold text-foreground">
              Bill {bill.billNo}
            </h1>
            <div className="flex flex-wrap gap-2">
              {bill.allowedActions.includes("pay") ? (
                <Button type="button" onClick={() => setDialog({ kind: "pay" })}>
                  Record payment
                </Button>
              ) : null}
              {bill.allowedActions.includes("cancel") ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDialog({ kind: "cancel" })}
                >
                  Cancel bill
                </Button>
              ) : null}
            </div>
          </div>

          {notice ? (
            <p role="status" className="rounded-md bg-muted p-3 text-sm text-foreground">
              {notice}
            </p>
          ) : null}

          <BillFacts bill={bill} />

          <section aria-labelledby="payments-heading" className="space-y-3">
            <h2 id="payments-heading" className="text-lg font-semibold text-foreground">
              Payments
            </h2>
            <BillPaymentsTable
              bill={bill}
              onReverse={(payment) => setDialog({ kind: "reverse", payment })}
            />
          </section>

          {dialog?.kind === "pay" ? (
            <RecordPaymentDialog
              bill={bill}
              onClose={() => setDialog(null)}
              onDone={done("Payment recorded.")}
            />
          ) : null}
          {dialog?.kind === "cancel" ? (
            <CancelBillDialog
              bill={bill}
              onClose={() => setDialog(null)}
              onDone={done("Bill cancelled.")}
            />
          ) : null}
          {dialog?.kind === "reverse" ? (
            <ReversePaymentDialog
              billNo={bill.billNo}
              payment={dialog.payment}
              onClose={() => setDialog(null)}
              onDone={done("Payment reversed.")}
            />
          ) : null}
        </>
      ) : null}
    </section>
  );
}
