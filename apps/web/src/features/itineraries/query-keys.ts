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

/** ENG-3 template keys. Lists are keyed by their filters; every template query starts with "itinerary-templates". */
export const templateKeys = {
  all: ["itinerary-templates"] as const,
  lists: ["itinerary-templates", "list"] as const,
  list: (params: {
    page: number;
    pageSize: number;
    q?: string | undefined;
    includeArchived: boolean;
  }) => ["itinerary-templates", "list", params] as const,
  detail: (templateId: string) => ["itinerary-templates", "detail", templateId] as const,
};
