/** Longest text excerpt a timeline view carries (D-068 (4)). */
export const TIMELINE_EXCERPT_MAX = 200;
/** Longest reason or outcome a timeline view carries (D-068 (4)). */
export const TIMELINE_LONG_TEXT_MAX = 500;

/**
 * The first `max` UTF-16 units of `text` (the contract's `max()` counts those), never ending on a
 * lone high surrogate, so the excerpt stays valid text.
 */
export function capText(text: string, max: number): string {
  if (text.length <= max) return text;
  let cut = max;
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  return text.slice(0, cut);
}

export function excerptOf(text: string): string {
  return capText(text, TIMELINE_EXCERPT_MAX);
}
