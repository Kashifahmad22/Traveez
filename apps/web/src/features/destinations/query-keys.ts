import type { DestinationListParams } from "./api/destinations-api";

/** Query keys for destinations. Mutations invalidate `all`, so the list and every picker result refresh. */
export const destinationKeys = {
  all: ["destinations"] as const,
  lists: () => [...destinationKeys.all, "list"] as const,
  list: (params: DestinationListParams) => [...destinationKeys.lists(), params] as const,
  options: (q: string, limit: number) => [...destinationKeys.all, "options", q, limit] as const,
};
