import { screen } from "@testing-library/react";
import type { QuotationDetail, QuotationShare, QuotationVersion } from "@ghar/contracts";
import { http, HttpResponse, type HttpHandler } from "msw";
import { vi } from "vitest";
import { makeGrantedUser, makeUser } from "@/test/fixtures";
import { CUSTOMER_ONE, customerDetail } from "@/test/customer-fixtures";
import { QUOTATION_ONE, quotationDetail } from "@/test/quotation-fixtures";
import { API } from "@/test/msw/customer-handlers";
import { server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

export const QUOTATIONS_URL = `${API}/quotations`;
export const QUOTATION_PATH = (id: string) => `/trips/quotations/${id}`;
export const DETAIL_URL = (id: string) => `${QUOTATIONS_URL}/${id}`;
export const VERSION_URL = (id: string, n: number) => `${DETAIL_URL(id)}/versions/${n}`;
export const PDF_URL = (id: string, n: number) => `${VERSION_URL(id, n)}/pdf`;
export const SHARES_URL = (id: string) => `${DETAIL_URL(id)}/shares`;
export const WHATSAPP_URL = (id: string, n: number) => `${VERSION_URL(id, n)}/shares/whatsapp`;
export const MARK_SHARED_URL = (id: string, shareId: string) =>
  `${DETAIL_URL(id)}/shares/${shareId}/mark-shared`;

/** Every permission a quotation owner holds (scope all); the default test user is the owner. */
export const ALL_QUOTATION_KEYS = [
  "quotations.view",
  "quotations.create",
  "quotations.edit",
  "quotations.approve",
  "itineraries.view",
  "enquiries.view",
  "customers.view",
];

/** Replaces the signed-in user with a non-owner holding exactly these keys. */
export function serveUserKeys(keys: string[]) {
  server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(keys))));
}

export function serveOwner() {
  server.use(http.get(`${API}/me`, () => HttpResponse.json(makeUser())));
}

/** Serves one quotation (detail, version, shares, customer). Test handlers come first; later calls win. */
export function serveQuotation(
  detail: QuotationDetail = quotationDetail(),
  handlers: HttpHandler[] = [],
  extra: {
    versions?: Record<number, QuotationVersion>;
    shares?: QuotationShare[];
  } = {},
) {
  const versions = extra.versions ?? {};
  server.use(
    ...handlers,
    http.get(DETAIL_URL(detail.id), () => HttpResponse.json(detail)),
    http.get(`${DETAIL_URL(detail.id)}/versions/:versionNo`, ({ params }) => {
      const n = Number(params.versionNo);
      const found = versions[n];
      if (found) return HttpResponse.json(found);
      return HttpResponse.json(
        {
          type: "about:blank",
          title: "Not found",
          status: 404,
          code: "NOT_FOUND",
          correlationId: "c",
        },
        { status: 404, headers: { "Content-Type": "application/problem+json" } },
      );
    }),
    http.get(SHARES_URL(detail.id), () => HttpResponse.json({ items: extra.shares ?? [] })),
    http.get(`${API}/customers/${CUSTOMER_ONE}`, () =>
      HttpResponse.json(customerDetail({ alternatePhones: ["+919811122233"] })),
    ),
  );
}

/** Renders the quotation page and waits for its heading. */
export async function openQuotation(id: string = QUOTATION_ONE) {
  renderApp(QUOTATION_PATH(id));
  return screen.findByRole("heading", { level: 1, name: /Quotation Q-2026-0001/ });
}

/** jsdom has no object URLs: stub them so the blob code path runs. */
export function stubObjectUrls() {
  const create = vi.fn(() => `blob:test-${Math.random().toString(36).slice(2)}`);
  const revoke = vi.fn();
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: create,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    writable: true,
    value: revoke,
  });
  return { create, revoke };
}

export function pdfResponse(bytes = "%PDF-1.4\n%test\n"): Response {
  return new Response(bytes, { status: 200, headers: { "Content-Type": "application/pdf" } });
}
