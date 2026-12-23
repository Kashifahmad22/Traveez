import type { BillListFilters } from "./api/supplier-bills-api";

/**
 * TanStack keys for supplier bills. Every bill write invalidates `["supplier-bills"]` as a whole: the detail, its
 * list rows and the other lists, so the server's settlement is re-read together.
 */
export const supplierBillKeys = {
  all: ["supplier-bills"] as const,
  lists: ["supplier-bills", "list"] as const,
  list: (filters: BillListFilters) => ["supplier-bills", "list", filters] as const,
  detail: (billId: string) => ["supplier-bills", "detail", billId] as const,
};
