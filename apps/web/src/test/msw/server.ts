import { afterAll, afterEach, beforeAll } from "vitest";
import { setupServer } from "msw/node";
import { defaultHandlers, recordRequest, resetRecordedRequests } from "./handlers";

/** MSW is used for component tests only. E2E runs against the real API. */
export const server = setupServer(...defaultHandlers());

/** Call once at the top level of a test file. Unhandled requests fail the test. */
export function registerMswLifecycle(): void {
  beforeAll(() => {
    server.listen({ onUnhandledRequest: "error" });
    server.events.on("request:start", ({ request }) => recordRequest(request));
  });
  afterEach(() => {
    server.resetHandlers(...defaultHandlers());
    resetRecordedRequests();
  });
  afterAll(() => server.close());
}
