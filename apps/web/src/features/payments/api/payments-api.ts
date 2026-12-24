import {
  bookingPaymentsSchema,
  setCancellationSettlementRequestSchema,
  confirmPaymentRequestSchema,
  failPaymentRequestSchema,
  paymentReturnRequestSchema,
  paymentSchema,
  recordPaymentRequestSchema,
  type BookingPayments,
  type ConfirmPaymentRequest,
  type FailPaymentRequest,
  type Payment,
  type PaymentReturnRequest,
  type RecordPaymentRequest,
  type SetCancellationSettlementRequest,
  type TcsPreview,
  type TcsPreviewQuery,
  tcsPreviewQuerySchema,
  tcsPreviewSchema,
} from "@ghar/contracts";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * FIN-001 payment endpoints (orchestrator-owned contract: packages/contracts/src/payments.ts, D-079).
 * Request bodies are validated with the contract schema before they are sent; responses are validated on
 * arrival. The UI never computes a total, balance or refundable amount: it shows what the API returns.
 */
export function createPaymentsApi(client: ApiClient) {
  const forBooking = (bookingId: string) => `/bookings/${encodeURIComponent(bookingId)}/payments`;
  const one = (paymentId: string) => `/payments/${encodeURIComponent(paymentId)}`;
  return {
    /** GET /bookings/:id/payments [finance.view]. Collection summary and ledger, oldest first. */
    list(bookingId: string, signal?: AbortSignal): Promise<BookingPayments> {
      return client.get(forBooking(bookingId), bookingPaymentsSchema, { signal });
    },
    /** POST /bookings/:id/payments [finance.create]. 201, or 200 for an idempotent replay. */
    record(bookingId: string, body: RecordPaymentRequest): Promise<Payment> {
      return client.post(
        forBooking(bookingId),
        recordPaymentRequestSchema.parse(body),
        paymentSchema,
      );
    },
    /** POST /payments/:id/confirm [finance.create]. PENDING to RECEIVED; a receipt number is given. */
    confirm(paymentId: string, body: ConfirmPaymentRequest): Promise<Payment> {
      return client.post(
        `${one(paymentId)}/confirm`,
        confirmPaymentRequestSchema.parse(body),
        paymentSchema,
      );
    },
    /** POST /payments/:id/fail [finance.create]. PENDING to FAILED, with a reason. */
    fail(paymentId: string, body: FailPaymentRequest): Promise<Payment> {
      return client.post(
        `${one(paymentId)}/fail`,
        failPaymentRequestSchema.parse(body),
        paymentSchema,
      );
    },
    /** POST /payments/:id/refunds [finance.approve]. A REFUND or a REVERSAL of one payment. */
    refund(paymentId: string, body: PaymentReturnRequest): Promise<Payment> {
      return client.post(
        `${one(paymentId)}/refunds`,
        paymentReturnRequestSchema.parse(body),
        paymentSchema,
      );
    },
    /**
     * POST /bookings/:id/cancellation-settlement [finance.approve]. FIN-006 (D-094): appends a revision of the
     * cancellation charge and answers the refreshed payments view, which replaces the cached one.
     */
    settleCancellation(
      bookingId: string,
      body: SetCancellationSettlementRequest,
    ): Promise<BookingPayments> {
      return client.post(
        `/bookings/${encodeURIComponent(bookingId)}/cancellation-settlement`,
        setCancellationSettlementRequestSchema.parse(body),
        bookingPaymentsSchema,
      );
    },
    /**
     * GET /bookings/:id/payments/tcs-preview [finance.create + sensitive.customer_payments]. FIN-007 (D-096): what the
     * server would collect on a receipt of this amount on this date. The browser shows it; it never works it out.
     */
    tcsPreview(
      bookingId: string,
      query: TcsPreviewQuery,
      signal?: AbortSignal,
    ): Promise<TcsPreview> {
      const params = new URLSearchParams(tcsPreviewQuerySchema.parse(query));
      return client.get(
        `${forBooking(bookingId)}/tcs-preview?${params.toString()}`,
        tcsPreviewSchema,
        {
          signal,
        },
      );
    },
    /** GET /payments/:id/receipt [finance.view]: the receipt PDF of a RECEIVED payment, as a Blob. */
    receiptBlob(paymentId: string, signal?: AbortSignal): Promise<Blob> {
      return client.getBlob(`${one(paymentId)}/receipt`, {
        expectedType: "application/pdf",
        signal,
      });
    },
  };
}

export type PaymentsApi = ReturnType<typeof createPaymentsApi>;
export const paymentsApi: PaymentsApi = createPaymentsApi(apiClient);
