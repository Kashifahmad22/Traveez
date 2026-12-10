import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { BookingSchedule, SetScheduleRequest } from "@ghar/contracts";
import { schedulesApi } from "./api/schedules-api";
import { scheduleKeys } from "./query-keys";

/**
 * Stores a new schedule revision. The response replaces the cached schedule at once, and the due list is
 * invalidated so its figures are re-read. Nothing is retried automatically: a 409 needs the user to reload.
 */
export function useScheduleWrite(bookingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SetScheduleRequest) => schedulesApi.set(bookingId, body),
    onSuccess: (schedule: BookingSchedule) => {
      queryClient.setQueryData(scheduleKeys.booking(bookingId), schedule);
      void queryClient.invalidateQueries({ queryKey: scheduleKeys.dueAll });
    },
  });
}

/** Re-reads the booking's schedule (after a 409, or from the reload action in the dialog). */
export function useReloadSchedule(bookingId: string) {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: scheduleKeys.booking(bookingId) });
}
