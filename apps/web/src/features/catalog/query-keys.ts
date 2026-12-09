/**
 * TanStack keys for the catalogue. `["catalog"]` prefixes every catalogue query so one write can refresh
 * the management lists and the selection lists together.
 */
export const catalogKeys = {
  root: ["catalog"] as const,
  hotels: {
    lists: ["catalog", "hotels", "list"] as const,
    list: (query: object) => ["catalog", "hotels", "list", query] as const,
    detail: (hotelId: string) => ["catalog", "hotels", "detail", hotelId] as const,
  },
  vehicles: {
    lists: ["catalog", "vehicles", "list"] as const,
    list: (query: object) => ["catalog", "vehicles", "list", query] as const,
    detail: (vehicleId: string) => ["catalog", "vehicles", "detail", vehicleId] as const,
  },
  selection: {
    root: ["catalog", "selection"] as const,
    hotels: (query: object) => ["catalog", "selection", "hotels", query] as const,
    hotel: (hotelId: string) => ["catalog", "selection", "hotel", hotelId] as const,
    vehicles: (query: object) => ["catalog", "selection", "vehicles", query] as const,
    vehicle: (vehicleId: string) => ["catalog", "selection", "vehicle", vehicleId] as const,
  },
  /** Active or all suppliers of one family, for the supplier pickers. */
  supplierOptions: (family: string, includeArchived: boolean) =>
    ["catalog", "supplier-options", family, includeArchived] as const,
};
