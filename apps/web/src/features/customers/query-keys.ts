/**
 * TanStack Query keys for CRM-1. `["customers"]` is the prefix for every customer query, so
 * invalidating it refreshes lists, details, lookups and access requests together.
 */
export const customerKeys = {
  all: ["customers"] as const,
  /** Prefix for every customer list (invalidate after any change that moves a row). */
  lists: ["customers", "list"] as const,
  list: (query: object) => ["customers", "list", query] as const,
  detail: (customerId: string) => ["customers", "detail", customerId] as const,
  /** Timeline pages of one customer at one version: any change to the customer loads it afresh. */
  timeline: (customerId: string, version: number) =>
    ["customers", "timeline", customerId, version] as const,
  lookup: (phoneE164: string) => ["customers", "lookup", phoneE164] as const,
  /** Owner candidates for one customer's transfer (prefix: ["customers","candidates","transfer"]). */
  transferCandidates: (customerId: string, q: string) =>
    ["customers", "candidates", "transfer", customerId, q] as const,
  /** Owner candidates for a customer being created (prefix: ["customers","candidates","owner"]). */
  ownerCandidates: (q: string) => ["customers", "candidates", "owner", q] as const,
  /** Assignment history of one customer (CRM-6). Changes to ownership refresh it via ["customers"]. */
  history: (customerId: string) => ["customers", "history", customerId] as const,
  mine: (query: object) => ["customers", "access-requests", "mine", query] as const,
  queue: (query: object) => ["customers", "access-requests", "queue", query] as const,
};
