import { http, HttpResponse, type HttpHandler } from "msw";
import {
  availabilityPeriod,
  hotelContract,
  hotelRate,
  roomCategory,
} from "../hotel-rates-fixtures";

const API = "/api/v1";
const HOTELS_PATH = `${API}/hotels`;
const ok = { ok: true };

/**
 * SUP-2 defaults: one room, one contract, one rate, no availability periods. Each route answers, so a test
 * that opens a tab never trips the unhandled-request guard. Tests override what they assert on.
 */
export function hotelRatesDefaultHandlers(): HttpHandler[] {
  return [
    http.get(`${HOTELS_PATH}/:hotelId/rooms`, () => HttpResponse.json({ items: [roomCategory()] })),
    http.post(`${HOTELS_PATH}/:hotelId/rooms`, () =>
      HttpResponse.json(roomCategory(), { status: 201 }),
    ),
    http.patch(`${API}/hotel-rooms/:roomId`, () => HttpResponse.json(roomCategory())),
    http.post(`${API}/hotel-rooms/:roomId/archive`, () =>
      HttpResponse.json(roomCategory({ archived: true, version: 3 })),
    ),
    http.post(`${API}/hotel-rooms/:roomId/restore`, () =>
      HttpResponse.json(roomCategory({ archived: false, version: 3 })),
    ),
    http.get(`${HOTELS_PATH}/:hotelId/availability`, () => HttpResponse.json({ items: [] })),
    http.post(`${HOTELS_PATH}/:hotelId/availability`, () =>
      HttpResponse.json(availabilityPeriod(), { status: 201 }),
    ),
    http.post(`${API}/hotel-availability/:periodId/remove`, () => HttpResponse.json(ok)),
    http.get(`${HOTELS_PATH}/:hotelId/contracts`, () =>
      HttpResponse.json({ items: [hotelContract()] }),
    ),
    http.post(`${HOTELS_PATH}/:hotelId/contracts`, () =>
      HttpResponse.json(hotelContract(), { status: 201 }),
    ),
    http.patch(`${API}/hotel-contracts/:contractId`, () => HttpResponse.json(hotelContract())),
    http.post(`${API}/hotel-contracts/:contractId/cancel`, () =>
      HttpResponse.json(hotelContract({ status: "CANCELLED", cancelReason: "Season closed" })),
    ),
    http.get(`${HOTELS_PATH}/:hotelId/rates`, () => HttpResponse.json({ items: [hotelRate()] })),
    http.post(`${HOTELS_PATH}/:hotelId/rates`, () =>
      HttpResponse.json(hotelRate(), { status: 201 }),
    ),
    http.get(`${API}/hotel-rates/:rateId/history`, () =>
      HttpResponse.json({ items: [hotelRate({ status: "SUPERSEDED", version: 1 })] }),
    ),
    http.post(`${API}/hotel-rates/:rateId/revise`, () =>
      HttpResponse.json(hotelRate({ version: 1 }), { status: 201 }),
    ),
    http.post(`${API}/hotel-rates/:rateId/retire`, () =>
      HttpResponse.json(hotelRate({ status: "RETIRED", endReason: "Season ended", version: 2 })),
    ),
  ];
}
