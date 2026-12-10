/**
 * TanStack Query keys for CRM-4. `["enquiries"]` is the prefix for every enquiry query, so invalidating it
 * refreshes lists, details, timelines and notes together. Customer pages read `enquiryKeys.list` too.
 */
export const enquiryKeys = {
  all: ["enquiries"] as const,
  lists: ["enquiries", "list"] as const,
  list: (query: object) => ["enquiries", "list", query] as const,
  detail: (enquiryId: string) => ["enquiries", "detail", enquiryId] as const,
  timelinePrefix: (enquiryId: string) => ["enquiries", "timeline", enquiryId] as const,
  timeline: (enquiryId: string, version: number) =>
    ["enquiries", "timeline", enquiryId, version] as const,
  notesPrefix: (enquiryId: string) => ["enquiries", "notes", enquiryId] as const,
  /** Assignment history of one enquiry (CRM-6). */
  history: (enquiryId: string) => ["enquiries", "history", enquiryId] as const,
  transferCandidates: (enquiryId: string, q: string) =>
    ["enquiries", "candidates", "transfer", enquiryId, q] as const,
  ownerCandidates: (q: string) => ["enquiries", "candidates", "owner", q] as const,
};
