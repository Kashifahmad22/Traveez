import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { BookingDetail } from "@ghar/contracts";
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
