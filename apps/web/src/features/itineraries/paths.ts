/** Screen paths for ENG-2. The index is the nav item; the editor sits under it (same itineraries.view gate). */
export const ITINERARIES_PATH = "/trips/itineraries";

export function itineraryEditorPath(itineraryId: string): string {
  return `${ITINERARIES_PATH}/${encodeURIComponent(itineraryId)}`;
}

export function enquiryPath(enquiryId: string): string {
  return `/sales/enquiries/${encodeURIComponent(enquiryId)}`;
}

/** ENG-3 template screens. The list is the nav item (itineraries.view); the detail sits under it. */
export const TEMPLATES_PATH = "/trips/itinerary-templates";

export function itineraryTemplatePath(templateId: string): string {
  return `${TEMPLATES_PATH}/${encodeURIComponent(templateId)}`;
}
