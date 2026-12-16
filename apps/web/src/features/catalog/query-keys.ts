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
  /** SUP-2 children of one hotel. Under ["catalog", "hotels"] so a hotel write can refresh them together. */
  hotelRates: {
    rooms: (hotelId: string, includeArchived: boolean) =>
      ["catalog", "hotels", "rooms", hotelId, includeArchived] as const,
    roomsRoot: (hotelId: string) => ["catalog", "hotels", "rooms", hotelId] as const,
    availability: (hotelId: string, from: string, to: string) =>
      ["catalog", "hotels", "availability", hotelId, from, to] as const,
    availabilityRoot: (hotelId: string) => ["catalog", "hotels", "availability", hotelId] as const,
    contracts: (hotelId: string) => ["catalog", "hotels", "contracts", hotelId] as const,
    rates: (hotelId: string, status: "active" | "all") =>
      ["catalog", "hotels", "rates", hotelId, status] as const,
    ratesRoot: (hotelId: string) => ["catalog", "hotels", "rates", hotelId] as const,
    rateHistory: (rateId: string) => ["catalog", "hotels", "rate-history", rateId] as const,
    rateHistoryRoot: ["catalog", "hotels", "rate-history"] as const,
  },
  /** SUP-3 children of one vehicle. Under ["catalog", "vehicles"] so a vehicle write can refresh them together. */
  vehicleRates: {
    availability: (vehicleId: string, from: string, to: string) =>
      ["catalog", "vehicles", "availability", vehicleId, from, to] as const,
    availabilityRoot: (vehicleId: string) =>
      ["catalog", "vehicles", "availability", vehicleId] as const,
    rates: (vehicleId: string, status: "active" | "all") =>
      ["catalog", "vehicles", "transport-rates", vehicleId, status] as const,
    ratesRoot: (vehicleId: string) =>
      ["catalog", "vehicles", "transport-rates", vehicleId] as const,
    rateHistory: (rateId: string) =>
      ["catalog", "vehicles", "transport-rate-history", rateId] as const,
    rateHistoryRoot: ["catalog", "vehicles", "transport-rate-history"] as const,
  },
  /** Active or all suppliers of one family, for the supplier pickers. */
  supplierOptions: (family: string, includeArchived: boolean) =>
    ["catalog", "supplier-options", family, includeArchived] as const,
};
