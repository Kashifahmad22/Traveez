/** Longest text excerpt a timeline view carries (D-068 (4)). */
export const TIMELINE_EXCERPT_MAX = 200;

/**
 * The first 200 UTF-16 units of `text` (the contract's `max(200)` counts those), never ending on a
 * lone high surrogate, so the excerpt stays valid text.
 */
export function excerptOf(text: string): string {
  if (text.length <= TIMELINE_EXCERPT_MAX) return text;
  let cut = TIMELINE_EXCERPT_MAX;
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  return text.slice(0, cut);
}
