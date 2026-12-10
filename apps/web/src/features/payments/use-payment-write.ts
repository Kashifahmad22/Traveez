import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Payment } from "@ghar/contracts";
import { scheduleKeys } from "@/features/schedules/query-keys";
import { paymentKeys } from "./query-keys";

/**
 * A payment write that returns the changed payment. Whatever the outcome, the booking's payments and its instalment
 * schedule are invalidated so the summary, the history and the coverage are re-read from the server together.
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
      // Coverage of the instalment schedule (FIN-002) and the due list follow every payment write.
      void queryClient.invalidateQueries({ queryKey: scheduleKeys.all });
    },
  });
}
