import { useMutation, useQueryClient } from "@tanstack/react-query";
import { bookingKeys } from "../query-keys";

/**
 * A supplier-confirmation write. On success the booking's service list is invalidated (a move also changes the
 * summary) and `onSuccess` receives the variables the write was called with, so the caller can close its dialog
 * and set the notice.
 */
export function useServiceWrite<TVars>(
  bookingId: string,
  write: (vars: TVars) => Promise<unknown>,
  onSuccess: (vars: TVars) => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: write,
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: bookingKeys.services(bookingId) });
      onSuccess(vars);
    },
  });
}

/** Re-reads the service list after a 409 so the user can continue from the latest version. */
export function useReloadServices(bookingId: string) {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: bookingKeys.services(bookingId) });
}
