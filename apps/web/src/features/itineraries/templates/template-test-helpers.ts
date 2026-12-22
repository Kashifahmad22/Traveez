import { http, HttpResponse } from "msw";
import { makeGrantedUser } from "@/test/fixtures";
import { API } from "@/test/msw/customer-handlers";
import { server } from "@/test/msw/server";
import { TEMPLATES_URL } from "@/test/msw/template-handlers";

export { TEMPLATES_URL };

export const templateDetailUrl = (templateId: string) => `${TEMPLATES_URL}/${templateId}`;

/** Signs in as a non-owner holding only these permission keys (scope all). */
export function serveUserWith(keys: string[]) {
  server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(keys))));
}

/** Captures the JSON body of the next request to a URL and answers it with the given response. */
export function capture(
  method: "post" | "put" | "patch",
  url: string,
  respond: () => Response,
): { body: Record<string, unknown> | undefined } {
  const seen: { body: Record<string, unknown> | undefined } = { body: undefined };
  server.use(
    http[method](url, async ({ request }) => {
      seen.body = (await request.json()) as Record<string, unknown>;
      return respond();
    }),
  );
  return seen;
}
