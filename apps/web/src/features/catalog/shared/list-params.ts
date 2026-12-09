import { useEffect, useState } from "react";

/** Debounce for the search box: the URL changes only after the user pauses typing. */
export const SEARCH_DEBOUNCE_MS = 300;

/** Positive integer page from the URL; anything else is page 1. */
export function parsePage(params: URLSearchParams): number {
  const page = Number(params.get("page"));
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

/** The URL value if it is one of the allowed values, otherwise undefined ("no filter"). */
export function pickEnum<T extends string>(
  value: string | null,
  allowed: readonly T[],
): T | undefined {
  return allowed.find((item) => item === value);
}

/** Copy of the params with the patch applied. An empty or undefined value removes the key. */
export function patchParams(
  params: URLSearchParams,
  patch: Readonly<Record<string, string | undefined>>,
): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === "") next.delete(key);
    else next.set(key, value);
  }
  return next;
}

/**
 * Local text for a search-like filter, written to the URL after a pause. When the URL value changes
 * from outside (back button, clear), the box follows it.
 */
export function useDebouncedText(
  urlValue: string,
  commit: (next: string) => void,
): readonly [string, (value: string) => void] {
  const [text, setText] = useState(urlValue);
  const [synced, setSynced] = useState(urlValue);
  if (urlValue !== synced) {
    setSynced(urlValue);
    setText(urlValue);
  }
  useEffect(() => {
    const next = text.trim();
    if (next === urlValue) return undefined;
    const timer = window.setTimeout(() => commit(next), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [text, urlValue, commit]);
  return [text, setText] as const;
}

/** The value, held back until it has stopped changing for `ms` milliseconds (selection filters). */
export function useDebouncedValue<T>(value: T, ms: number = SEARCH_DEBOUNCE_MS): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}
