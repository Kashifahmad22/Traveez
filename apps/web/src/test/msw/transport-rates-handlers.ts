import { http, HttpResponse, type HttpHandler } from "msw";
import { transportRate, vehicleAvailabilityPeriod } from "../transport-rates-fixtures";

const API = "/api/v1";
const VEHICLES_PATH = `${API}/transport/vehicles`;
const ok = { ok: true };

/**
 * SUP-3 defaults: one rate, no availability periods. Each route answers, so opening a tab never trips the
 * unhandled-request guard. Tests override what they assert on.
 */
export function transportRatesDefaultHandlers(): HttpHandler[] {
  return [
    http.get(`${VEHICLES_PATH}/:vehicleId/availability`, () => HttpResponse.json({ items: [] })),
    http.post(`${VEHICLES_PATH}/:vehicleId/availability`, () =>
      HttpResponse.json(vehicleAvailabilityPeriod(), { status: 201 }),
    ),
    http.post(`${API}/transport-availability/:periodId/remove`, () => HttpResponse.json(ok)),
    http.get(`${VEHICLES_PATH}/:vehicleId/rates`, () =>
      HttpResponse.json({ items: [transportRate()] }),
    ),
    http.post(`${VEHICLES_PATH}/:vehicleId/rates`, () =>
      HttpResponse.json(transportRate(), { status: 201 }),
    ),
    http.get(`${API}/transport-rates/:rateId/history`, () =>
      HttpResponse.json({ items: [transportRate({ status: "SUPERSEDED", version: 1 })] }),
    ),
    http.post(`${API}/transport-rates/:rateId/revise`, () =>
      HttpResponse.json(transportRate({ version: 1 }), { status: 201 }),
    ),
    http.post(`${API}/transport-rates/:rateId/retire`, () =>
      HttpResponse.json(
        transportRate({ status: "RETIRED", endReason: "Season ended", version: 2 }),
      ),
    ),
  ];
}
