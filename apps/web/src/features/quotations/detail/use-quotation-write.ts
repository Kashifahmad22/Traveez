import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QuotationDetail } from "@ghar/contracts";
import { quotationKeys } from "../query-keys";

/**
 * A write that returns the updated quotation. The response replaces the cached detail at once, then every
 * quotation query (lists, versions, shares) is invalidated so nothing stale stays on screen.
 */
export function useQuotationWrite<TVars>(
  quotationId: string,
  write: (vars: TVars) => Promise<QuotationDetail>,
  onDone?: (quotation: QuotationDetail) => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: write,
    onSuccess: (quotation) => {
      queryClient.setQueryData(quotationKeys.detail(quotationId), quotation);
      void queryClient.invalidateQueries({ queryKey: quotationKeys.all });
      onDone?.(quotation);
    },
  });
}

/** Re-reads the quotation after a 409 so the user can continue from the latest version. */
export function useReloadQuotation(quotationId: string) {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: quotationKeys.detail(quotationId) });
}
