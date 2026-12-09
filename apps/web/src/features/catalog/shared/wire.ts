/**
 * Helpers for turning form text into request bodies. They only move text into the wire shape; the
 * contract schemas decide what is valid.
 */

/** Comma or line separated text → a list, trimmed, blanks dropped. */
export function parseList(text: string): string[] {
  return text
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

/** Trimmed text, or null when blank (an explicit clear on update). */
export function blankToNull(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
}

/** A whole number typed as text, or undefined when the text is not one. */
export function wholeNumber(text: string): number | undefined {
  const trimmed = text.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : undefined;
}

export type Wire = Record<string, unknown>;

/** The keys whose value differs from the record's, JSON-compared. Undefined keys are not sent. */
export function changedFields(next: Wire, prev: Wire): Wire {
  const changed: Wire = {};
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined) continue;
    if (JSON.stringify(value) !== JSON.stringify(prev[key])) changed[key] = value;
  }
  return changed;
}

/** Drops null and undefined keys, for a create body (the contract's defaults apply). */
export function withoutBlanks(wire: Wire): Wire {
  return Object.fromEntries(
    Object.entries(wire).filter(([, value]) => value !== null && value !== undefined),
  );
}
