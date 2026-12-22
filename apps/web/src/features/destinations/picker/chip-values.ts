/**
 * Destination chips as a list of names. Adding trims the text (the contract keeps names as typed), drops blanks,
 * ignores a name already listed (the contract refuses "Listed twice" ignoring case) and never goes past the limit.
 */
export function addDestinationName(current: readonly string[], raw: string, max: number): string[] {
  const name = raw.trim();
  if (name === "" || current.length >= max) return [...current];
  const lower = name.toLowerCase();
  if (current.some((existing) => existing.toLowerCase() === lower)) return [...current];
  return [...current, name];
}
