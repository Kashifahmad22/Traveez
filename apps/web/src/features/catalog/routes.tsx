import { permissionKey } from "@ghar/contracts";
import type { RouteObject } from "react-router";
import { RequirePermission } from "@/app/shell/require-permission";
import { HotelDetailPage } from "./hotels/hotel-detail-page";
import { HotelListPage } from "./hotels/hotel-list-page";
import { CreateHotelPage, EditHotelPage } from "./hotels/hotel-pages";
import { CreateVehiclePage, EditVehiclePage } from "./vehicles/vehicle-pages";
import { VehicleDetailPage } from "./vehicles/vehicle-detail-page";
import { VehicleListPage } from "./vehicles/vehicle-list-page";
import { CatalogSelectionPage, CATALOG_SELECTION_PATH } from "./selection/selection-page";
import { HOTELS_PATH } from "./hotels/hotel-list-page";
import { VEHICLES_PATH } from "./vehicles/vehicle-list-page";

/**
 * Screens keyed by the nav item path. Each nav item's gate covers its list and detail; create and edit sit
 * outside that gate, each with its own key (the API lets a `<module>.create` holder create one).
 */
export const CATALOG_FEATURE_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  [HOTELS_PATH]: [
    { index: true, element: <HotelListPage /> },
    { path: ":hotelId", element: <HotelDetailPage /> },
  ],
  [VEHICLES_PATH]: [
    { index: true, element: <VehicleListPage /> },
    { path: ":vehicleId", element: <VehicleDetailPage /> },
  ],
  [CATALOG_SELECTION_PATH]: [{ index: true, element: <CatalogSelectionPage /> }],
};

export const CATALOG_STANDALONE_ROUTES: readonly RouteObject[] = [
  {
    path: `${HOTELS_PATH}/new`,
    element: (
      <RequirePermission gate={{ key: permissionKey("hotels", "create") }}>
        <CreateHotelPage />
      </RequirePermission>
    ),
  },
  {
    path: `${HOTELS_PATH}/:hotelId/edit`,
    element: (
      <RequirePermission gate={{ key: permissionKey("hotels", "edit") }}>
        <EditHotelPage />
      </RequirePermission>
    ),
  },
  {
    path: `${VEHICLES_PATH}/new`,
    element: (
      <RequirePermission gate={{ key: permissionKey("transport", "create") }}>
        <CreateVehiclePage />
      </RequirePermission>
    ),
  },
  {
    path: `${VEHICLES_PATH}/:vehicleId/edit`,
    element: (
      <RequirePermission gate={{ key: permissionKey("transport", "edit") }}>
        <EditVehiclePage />
      </RequirePermission>
    ),
  },
];
