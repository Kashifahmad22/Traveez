import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { SupplierBillDetail } from "@ghar/contracts";
import { supplierBillKeys } from "./query-keys";

/**
 * A bill write that returns the bill's detail. The returned detail replaces the cached one, and every bill query is
 * invalidated afterwards, so the list rows and the settlement are re-read from the server together.
 */
export function useBillWrite<TVars>(
  write: (vars: TVars) => Promise<SupplierBillDetail>,
  onDone: (bill: SupplierBillDetail) => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: write,
    onSuccess: (bill) => {
      queryClient.setQueryData(supplierBillKeys.detail(bill.id), bill);
      onDone(bill);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: supplierBillKeys.all });
    },
  });
}
