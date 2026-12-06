/**
 * Short form of a record id for display. Ids are UUIDv7, whose leading characters are a timestamp and
 * barely change between records, so the tail is the part that tells records apart. Always pair with the
 * full id in a `title` attribute.
 */
export function shortId(id: string | null | undefined): string {
  if (!id) return "—";
  return id.length > 8 ? `…${id.slice(-8)}` : id;
}
