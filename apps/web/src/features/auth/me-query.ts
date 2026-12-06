/**
 * The only place the current user is stored. It lives in the TanStack Query cache, never in
 * browser storage. Logout and expiry call `queryClient.clear()`.
 */
export const ME_QUERY_KEY = ["me"] as const;

/** Access changes are rare; a minute of staleness is acceptable. Focus refetch catches changes. */
export const ME_STALE_TIME_MS = 60_000;
