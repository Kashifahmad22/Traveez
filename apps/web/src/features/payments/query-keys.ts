/**
 * TanStack keys for booking payments. One key per booking; every payment write invalidates that key so the
 * summary and the history are re-read from the server together.
 */
export const paymentKeys = {
  all: ["payments"] as const,
  booking: (bookingId: string) => ["payments", "booking", bookingId] as const,
  /** FIN-007: the TCS preview for one amount and receipt date on one booking. */
  tcsPreview: (bookingId: string, amountPaise: string, receivedOn: string) =>
    ["payments", "booking", bookingId, "tcs-preview", amountPaise, receivedOn] as const,
};
