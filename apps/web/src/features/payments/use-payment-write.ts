import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Payment } from "@ghar/contracts";
import { paymentKeys } from "./query-keys";

/**
 * A payment write that returns the changed payment. Whatever the outcome, the booking's payments are invalidated
 * so the summary and the history are re-read from the server (a failed write may still reveal a newer state).
 */
export function usePaymentWrite<TVars>(
  bookingId: string,
  write: (vars: TVars) => Promise<Payment>,
  onDone?: (payment: Payment) => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: write,
    onSuccess: (payment) => {
      onDone?.(payment);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: paymentKeys.booking(bookingId) });
    },
  });
}
