import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { paymentsApi } from "../api/payments-api";
import { paymentKeys } from "../query-keys";

/** Pause after the last keystroke before asking the server (the amount field is typed digit by digit). */
export const TCS_PREVIEW_DEBOUNCE_MS = 300;

/**
 * The TCS preview for an amount and a receipt date, asked of the server once both are valid. `null` values mean
 * "no question yet" and make no request. `settled` is false while the answer is for an older entry.
 */
export function useTcsPreview(
  bookingId: string,
  amountPaise: string | null,
  receivedOn: string | null,
) {
  const input = useMemo(
    () => (amountPaise !== null && receivedOn !== null ? { amountPaise, receivedOn } : null),
    [amountPaise, receivedOn],
  );
  const debounced = useDebounced(input, TCS_PREVIEW_DEBOUNCE_MS);
  const settled = sameInput(input, debounced);
  const query = useQuery({
    queryKey: debounced
      ? paymentKeys.tcsPreview(bookingId, debounced.amountPaise, debounced.receivedOn)
      : ["payments", "booking", bookingId, "tcs-preview", "idle"],
    queryFn: ({ signal }) => {
      if (!debounced) throw new Error("TCS preview asked without an amount and date");
      return paymentsApi.tcsPreview(bookingId, debounced, signal);
    },
    enabled: debounced !== null,
  });
  return { active: input !== null, settled, ...query };
}

function sameInput(
  a: { amountPaise: string; receivedOn: string } | null,
  b: { amountPaise: string; receivedOn: string } | null,
): boolean {
  if (a === null || b === null) return a === b;
  return a.amountPaise === b.amountPaise && a.receivedOn === b.receivedOn;
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}
