/** Screen paths for BOOK-001. The index is the nav item (bookings.view); the booking page sits under it. */
export const BOOKINGS_PATH = "/trips/bookings";

export function bookingPath(bookingId: string): string {
  return `${BOOKINGS_PATH}/${encodeURIComponent(bookingId)}`;
}
