import { http, HttpResponse } from "msw";
import { supplierDetail, supplierPage } from "../supplier-fixtures";

export const SUPPLIER_API = "/api/v1";

/** The three family bases (SUPPLIER_FAMILY_BASE). Tests address them by these strings. */
export const HOTEL_BASE = `${SUPPLIER_API}/hotel-suppliers`;
export const TRANSPORT_BASE = `${SUPPLIER_API}/transport/vendors`;
export const OTHER_BASE = `${SUPPLIER_API}/suppliers`;

/**
 * Empty supplier backend for component tests: no rows on any family, and a detail for any id. Tests add
 * one override per behaviour under test (later `server.use` calls win).
 */
export function supplierDefaultHandlers() {
  return [HOTEL_BASE, TRANSPORT_BASE, OTHER_BASE].flatMap((base) => [
    http.get(base, () => HttpResponse.json(supplierPage([]))),
    http.get(`${base}/:supplierId`, () => HttpResponse.json(supplierDetail())),
  ]);
}
