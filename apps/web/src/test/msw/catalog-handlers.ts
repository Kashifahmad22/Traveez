import { http, HttpResponse, type HttpHandler } from "msw";
import {
  hotelDetail,
  hotelPage,
  hotelSelection,
  selectionPage,
  vehicleDetail,
  vehiclePage,
  vehicleSelection,
} from "../catalog-fixtures";
import { hotelRatesDefaultHandlers } from "./hotel-rates-handlers";
import { transportRatesDefaultHandlers } from "./transport-rates-handlers";
import { supplierDefaultHandlers } from "./supplier-handlers";

const API = "/api/v1";

export const HOTELS_PATH = `${API}/hotels`;
export const VEHICLES_PATH = `${API}/transport/vehicles`;
export const SELECTION_HOTELS = `${API}/catalog/selection/hotels`;
export const SELECTION_VEHICLES = `${API}/catalog/selection/vehicles`;

/**
 * Empty catalogue backend for component tests: no rows on any list, a detail for any id, and the supplier
 * lists the pickers read. Tests put their overrides first (`catalogHandlers([...])`), which win.
 */
export function catalogDefaultHandlers(): HttpHandler[] {
  return [
    http.get(HOTELS_PATH, () => HttpResponse.json(hotelPage([]))),
    http.get(`${HOTELS_PATH}/:hotelId`, () => HttpResponse.json(hotelDetail())),
    http.get(VEHICLES_PATH, () => HttpResponse.json(vehiclePage([]))),
    http.get(`${VEHICLES_PATH}/:vehicleId`, () => HttpResponse.json(vehicleDetail())),
    http.get(SELECTION_HOTELS, () => HttpResponse.json(selectionPage([]))),
    http.get(SELECTION_VEHICLES, () => HttpResponse.json(selectionPage([]))),
    http.get(`${SELECTION_HOTELS}/:hotelId`, () => HttpResponse.json(hotelSelection())),
    http.get(`${SELECTION_VEHICLES}/:vehicleId`, () => HttpResponse.json(vehicleSelection())),
    ...hotelRatesDefaultHandlers(),
    ...transportRatesDefaultHandlers(),
    ...supplierDefaultHandlers(),
  ];
}

/** Overrides first, then the empty defaults, so a single `server.use` call gives the overrides priority. */
export function catalogHandlers(overrides: HttpHandler[] = []): HttpHandler[] {
  return [...overrides, ...catalogDefaultHandlers()];
}
