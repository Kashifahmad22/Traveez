import { useInfiniteQuery, type QueryKey } from "@tanstack/react-query";

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

/**
 * Cursor-paged list (interactions, notes). Pages are appended in the order the server returns them;
 * nothing is sorted, filtered or cached beyond the query cache.
 */
export function useCursorList<T>(
  queryKey: QueryKey,
  load: (cursor: string | undefined, signal: AbortSignal) => Promise<CursorPage<T>>,
) {
  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) => load(pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  return { query, items };
}
