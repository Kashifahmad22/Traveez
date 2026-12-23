import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { BookingDetail } from "@ghar/contracts";
import { invoiceKeys } from "@/features/invoices/query-keys";
import { paymentKeys } from "@/features/payments/query-keys";
import { scheduleKeys } from "@/features/schedules/query-keys";
import { bookingKeys } from "../query-keys";

/**
 * A write that returns the updated booking. The response replaces the cached booking at once; every booking
 * query (the list included) is then invalidated so nothing stale stays on screen.
 */
export function useBookingWrite<TVars>(
  bookingId: string,
  write: (vars: TVars) => Promise<BookingDetail>,
  onDone?: (booking: BookingDetail) => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: write,
    onSuccess: (booking) => {
      queryClient.setQueryData(bookingKeys.detail(bookingId), booking);
      void queryClient.invalidateQueries({ queryKey: bookingKeys.all });
      onDone?.(booking);
    },
  });
}

/** Re-reads the booking after a 409 so the user can continue from the latest version. */
export function useReloadBooking(bookingId: string) {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: bookingKeys.detail(bookingId) });
}

/**
 * A status move changes the payments, schedule and invoice sections of the same page (a cancelled booking shows
 * "no balance due" and no "Record payment"). Those are separate queries, so they are re-read with the booking.
 */
export function invalidateBookingMoneyViews(queryClient: QueryClient, bookingId: string) {
  void queryClient.invalidateQueries({ queryKey: paymentKeys.booking(bookingId) });
  void queryClient.invalidateQueries({ queryKey: scheduleKeys.booking(bookingId) });
  void queryClient.invalidateQueries({ queryKey: invoiceKeys.all });
}
