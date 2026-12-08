import type { SupplierFamily } from "@ghar/contracts";

/**
 * TanStack keys for the supplier lists. `["suppliers"]` prefixes every supplier query, so a write can
 * refresh all three families at once; each family's lists and details sit under their own family key.
 */
export const supplierKeys = {
  root: ["suppliers"] as const,
  family: (family: SupplierFamily) => ["suppliers", family] as const,
  lists: (family: SupplierFamily) => ["suppliers", family, "list"] as const,
  list: (family: SupplierFamily, query: object) => ["suppliers", family, "list", query] as const,
  detail: (family: SupplierFamily, supplierId: string) =>
    ["suppliers", family, "detail", supplierId] as const,
};
