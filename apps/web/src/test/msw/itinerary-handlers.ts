import { http, HttpResponse } from "msw";
import { itineraryDetail, itineraryList } from "../itinerary-fixtures";
import { API } from "./customer-handlers";

export const ITINERARIES_URL = `${API}/itineraries`;

/**
 * Empty ENG-2 backend: no options for any enquiry, and a detail for any id. Tests put their overrides first
 * (MSW: the first match wins). Writes return the default detail unless a test overrides them.
 */
export function itineraryDefaultHandlers() {
  return [
    http.get(ITINERARIES_URL, () => HttpResponse.json(itineraryList([]))),
    http.get(`${ITINERARIES_URL}/:itineraryId`, () => HttpResponse.json(itineraryDetail())),
    http.patch(`${ITINERARIES_URL}/:itineraryId`, () => HttpResponse.json(itineraryDetail())),
    http.put(`${ITINERARIES_URL}/:itineraryId/days`, () => HttpResponse.json(itineraryDetail())),
    http.post(`${ITINERARIES_URL}/:itineraryId/duplicate`, () =>
      HttpResponse.json(itineraryDetail(), { status: 201 }),
    ),
    http.post(`${ITINERARIES_URL}/:itineraryId/archive`, () =>
      HttpResponse.json(itineraryDetail()),
    ),
    http.post(`${ITINERARIES_URL}/:itineraryId/restore`, () =>
      HttpResponse.json(itineraryDetail()),
    ),
    http.post(ITINERARIES_URL, () => HttpResponse.json(itineraryDetail(), { status: 201 })),
  ];
}
