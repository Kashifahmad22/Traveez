import type { QueryClient } from "@tanstack/react-query";
import type { EnquiryDetail } from "@ghar/contracts";
import { ApiError } from "@/lib/api/errors";
import { enquiryKeys } from "../query-keys";

/**
 * After a successful write the server's returned view replaces the cached detail (never a local guess),
 * and lists and the activity feed are refreshed so every screen shows the same version.
 */
export function storeEnquiry(queryClient: QueryClient, updated: EnquiryDetail): void {
  queryClient.setQueryData(enquiryKeys.detail(updated.id), updated);
  void queryClient.invalidateQueries({ queryKey: enquiryKeys.lists });
  void queryClient.invalidateQueries({ queryKey: enquiryKeys.timelinePrefix(updated.id) });
}

/**
 * A stale version (409) or a state conflict (422) means the cached view is out of date: reload it so the
 * buttons and the status list match the server again.
 */
export function refreshAfterFailure(
  queryClient: QueryClient,
  enquiryId: string,
  error: unknown,
): void {
  if (error instanceof ApiError && (error.status === 409 || error.status === 422)) {
    void queryClient.invalidateQueries({ queryKey: enquiryKeys.detail(enquiryId) });
  }
}
