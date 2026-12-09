/**
 * TanStack keys for ENG-2. `["itineraries"]` prefixes every itinerary query. The enquiry's option list has
 * its own key per archived filter, so creating, duplicating or archiving an option refreshes it at once.
 */
export const itineraryKeys = {
  all: ["itineraries"] as const,
  lists: ["itineraries", "list"] as const,
  list: (enquiryId: string, includeArchived: boolean) =>
    ["itineraries", "list", enquiryId, includeArchived] as const,
  detail: (itineraryId: string) => ["itineraries", "detail", itineraryId] as const,
};
