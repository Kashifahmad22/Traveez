import { http, HttpResponse } from "msw";
import { templateDetail, templateList } from "../template-fixtures";
import { API } from "./customer-handlers";

export const TEMPLATES_URL = `${API}/itinerary-templates`;

/**
 * Empty ENG-3 backend: no templates, and a detail for any id. Tests put their overrides first (MSW: the first match
 * wins). Writes return the default detail unless a test overrides them.
 */
export function templateDefaultHandlers() {
  return [
    http.get(TEMPLATES_URL, () => HttpResponse.json(templateList([]))),
    http.get(`${TEMPLATES_URL}/:templateId`, () => HttpResponse.json(templateDetail())),
    http.patch(`${TEMPLATES_URL}/:templateId`, () => HttpResponse.json(templateDetail())),
    http.put(`${TEMPLATES_URL}/:templateId/days`, () => HttpResponse.json(templateDetail())),
    http.post(`${TEMPLATES_URL}/:templateId/archive`, () => HttpResponse.json(templateDetail())),
    http.post(`${TEMPLATES_URL}/:templateId/restore`, () => HttpResponse.json(templateDetail())),
    http.post(TEMPLATES_URL, () => HttpResponse.json(templateDetail(), { status: 201 })),
  ];
}
