import { permissionKey, type SupplierFamily } from "@ghar/contracts";
import type { RouteObject } from "react-router";
import { RequirePermission } from "@/app/shell/require-permission";
import { SupplierDetailPage } from "./detail/supplier-detail-page";
import { CreateSupplierPage, EditSupplierPage } from "./forms/supplier-form-pages";
import { SupplierListPage } from "./list/supplier-list-page";
import { FAMILIES, FAMILY_CONFIG } from "./family";

/**
 * Screens keyed by the nav item path (/catalog/hotels, /catalog/transport, /catalog/suppliers). The list
 * and detail sit under the nav item's gate (`<module>.view`). Each family mounts only its own base.
 */
function familyRoutes(family: SupplierFamily): RouteObject[] {
  return [
    { index: true, element: <SupplierListPage family={family} /> },
    { path: ":supplierId", element: <SupplierDetailPage family={family} /> },
  ];
}

export const SUPPLIER_ROUTES: Readonly<Record<string, RouteObject[]>> = Object.fromEntries(
  FAMILIES.map((family) => [FAMILY_CONFIG[family].navPath, familyRoutes(family)]),
);

/**
 * Create and edit sit outside the list's gate, each with its own key, as for enquiries: the API lets a
 * `<module>.create` holder create a supplier, and a `<module>.edit` holder edit one.
 */
export const SUPPLIER_STANDALONE_ROUTES: readonly RouteObject[] = FAMILIES.flatMap((family) => {
  const { navPath, module } = FAMILY_CONFIG[family];
  return [
    {
      path: `${navPath}/new`,
      element: (
        <RequirePermission gate={{ key: permissionKey(module, "create") }}>
          <CreateSupplierPage family={family} />
        </RequirePermission>
      ),
    },
    {
      path: `${navPath}/:supplierId/edit`,
      element: (
        <RequirePermission gate={{ key: permissionKey(module, "edit") }}>
          <EditSupplierPage family={family} />
        </RequirePermission>
      ),
    },
  ];
});
