import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { bookingsApi } from "../api/bookings-api";
import { bookingPath } from "../paths";
import { bookingKeys } from "../query-keys";
import { quotationKeys } from "@/features/quotations/query-keys";
import type { CreateBookingRequest } from "@ghar/contracts";

/**
 * Records the acceptance and converts in one request. On 201 the booking is cached, the quotation and
 * booking lists are invalidated (the quotation now shows its booking) and the screen opens the booking.
 */
export function useConvertToBooking() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: (body: CreateBookingRequest) => bookingsApi.create(body),
    onSuccess: (booking) => {
      queryClient.setQueryData(bookingKeys.detail(booking.id), booking);
      void queryClient.invalidateQueries({ queryKey: quotationKeys.all });
      void queryClient.invalidateQueries({ queryKey: bookingKeys.all });
      navigate(bookingPath(booking.id));
    },
  });
}
