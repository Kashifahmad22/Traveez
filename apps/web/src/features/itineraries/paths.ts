/** Screen paths for ENG-2. The index is the nav item; the editor sits under it (same itineraries.view gate). */
export const ITINERARIES_PATH = "/trips/itineraries";

export function itineraryEditorPath(itineraryId: string): string {
  return `${ITINERARIES_PATH}/${encodeURIComponent(itineraryId)}`;
}

export function enquiryPath(enquiryId: string): string {
  return `/sales/enquiries/${encodeURIComponent(enquiryId)}`;
}
