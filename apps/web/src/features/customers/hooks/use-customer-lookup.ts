import { useQuery } from "@tanstack/react-query";
import { normalizePhone } from "@ghar/contracts";
import { useEffect, useState } from "react";
import { customersApi } from "../api/customers-api";
import { customerKeys } from "../query-keys";

export const LOOKUP_DEBOUNCE_MS = 400;

/** The value after it has stopped changing for `delayMs`. */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/**
 * Lookup-before-create (D-062). Runs only for a phone the contract accepts, once typing pauses. `current`
 * is true when the result on screen belongs to what the user has typed now (not an earlier number).
 */
export function useCustomerLookup(rawPhone: string) {
  const e164 = normalizePhone(rawPhone);
  const debounced = useDebouncedValue(e164, LOOKUP_DEBOUNCE_MS);
  const phone = debounced ?? "";
  const query = useQuery({
    queryKey: customerKeys.lookup(phone),
    queryFn: ({ signal }) => customersApi.lookup(phone, signal),
    enabled: phone !== "",
  });
  return { e164, current: debounced !== null && debounced === e164, query };
}
