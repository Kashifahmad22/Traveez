import { useQuery } from "@tanstack/react-query";
import type { SupplierFamily } from "@ghar/contracts";
import { suppliersApi } from "@/features/suppliers/api/suppliers-api";
import { supplierKeys } from "@/features/suppliers/query-keys";

/** The first page of active suppliers in one family, by name: the picker's options (names and ids only). */
const PICKER_QUERY = { page: 1, pageSize: 100, includeArchived: false, sort: "name" } as const;

/**
 * Active suppliers of one family for the service's supplier picker. Loaded only when the dialog is open and the
 * caller can list the family (`enabled`). The supplier directory's own endpoint is the source; nothing is invented.
 */
export function useSupplierOptions(family: SupplierFamily, enabled: boolean) {
  return useQuery({
    queryKey: supplierKeys.list(family, PICKER_QUERY),
    queryFn: ({ signal }) => suppliersApi[family].list(PICKER_QUERY, signal),
    enabled,
  });
}
