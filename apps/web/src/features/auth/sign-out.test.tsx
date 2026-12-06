import { CSRF_HEADER_NAME } from "@ghar/contracts";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TEST_CSRF_TOKEN } from "@/test/fixtures";
import { recordedRequests } from "@/test/msw/handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { LOGOUT_TIMEOUT_MS } from "./auth-provider";
import { PENDING_LOGOUT_TEXT } from "./sign-out-unconfirmed";

registerMswLifecycle();

const API = "/api/v1";
const WARNING_TITLE = "Sign-out not confirmed";
const NORMAL_NOTICE = "You have been signed out.";

function logoutRequests() {
  return recordedRequests.filter((r) => r.method === "POST" && r.url.endsWith("/auth/logout"));
}

/** Sequence of logout responses; each request consumes the next one. */
function logoutResponses(...statuses: number[]) {
  let i = 0;
  server.use(
    http.post(`${API}/auth/logout`, async ({ request }) => {
      if (request.headers.get(CSRF_HEADER_NAME) !== TEST_CSRF_TOKEN) {
        return problem(403, "FORBIDDEN");
      }
      const status = statuses[Math.min(i, statuses.length - 1)] ?? 200;
      i += 1;
      await delay(20);
      if (status === 200) return HttpResponse.json({ ok: true });
      return problem(status, status === 401 ? "SESSION_EXPIRED" : "INTERNAL_ERROR");
    }),
  );
}

async function signInAndSignOut(user: ReturnType<typeof userEvent.setup>) {
  const rendered = renderApp("/");
  await screen.findByRole("heading", { name: /^Welcome,/ });
  await user.click(screen.getByRole("button", { name: "Account menu" }));
  await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
  await screen.findByRole("heading", { name: "Sign in" });
  return rendered;
}

function expectNoSecretsInStorage() {
  expect(window.localStorage.length).toBe(0);
  expect(window.sessionStorage.length).toBe(0);
  const dump = JSON.stringify({ ...window.localStorage, ...window.sessionStorage });
  expect(dump).not.toContain(TEST_CSRF_TOKEN);
  expect(dump).not.toContain("gb_session");
}

afterEach(() => {
  vi.useRealTimers();
});

describe("sign out", () => {
  it("success: normal signed-out state, no warning, no retry action", async () => {
    logoutResponses(200);
    const user = userEvent.setup();
    const { queryClient } = await signInAndSignOut(user);

    expect(await screen.findByRole("status")).toHaveTextContent(NORMAL_NOTICE);
    expect(screen.queryByText(WARNING_TITLE)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry sign out" })).not.toBeInTheDocument();
    expect(queryClient.getQueryData(["me"])).toBeUndefined();
    expect(logoutRequests()).toHaveLength(1);
    expectNoSecretsInStorage();
  });

  it("401 from logout: the session is already gone, so the normal signed-out state", async () => {
    logoutResponses(401);
    const user = userEvent.setup();
    await signInAndSignOut(user);

    expect(await screen.findByRole("status")).toHaveTextContent(NORMAL_NOTICE);
    expect(screen.queryByRole("button", { name: "Retry sign out" })).not.toBeInTheDocument();
  });

  it("503: the warning and the retry action stay visible; cache and user data are cleared", async () => {
    logoutResponses(503);
    const user = userEvent.setup();
    const { queryClient } = await signInAndSignOut(user);

    const warning = await screen.findByRole("alert");
    expect(warning).toHaveTextContent(WARNING_TITLE);
    expect(warning).toHaveTextContent("may still be active");
    expect(screen.getByRole("button", { name: "Retry sign out" })).toBeEnabled();
    expect(screen.queryByText(NORMAL_NOTICE)).not.toBeInTheDocument();
    expect(screen.queryByText(/securely/i)).not.toBeInTheDocument();

    // Cleared after the FIRST attempt, before any retry.
    expect(queryClient.getQueryData(["me"])).toBeUndefined();
    // The provider's disabled /me observer may re-register an empty entry; none may hold data.
    for (const query of queryClient.getQueryCache().getAll()) {
      expect(query.state.data).toBeUndefined();
    }
    expect(screen.queryByRole("button", { name: "Account menu" })).not.toBeInTheDocument();
    expectNoSecretsInStorage();
  });

  it("retry succeeds after an initial 503: the warning clears", async () => {
    logoutResponses(503, 200);
    const user = userEvent.setup();
    await signInAndSignOut(user);

    await user.click(await screen.findByRole("button", { name: "Retry sign out" }));

    expect(await screen.findByRole("status")).toHaveTextContent(NORMAL_NOTICE);
    expect(screen.queryByText(WARNING_TITLE)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry sign out" })).not.toBeInTheDocument();
    const calls = logoutRequests();
    expect(calls).toHaveLength(2);
    // The retry used the real endpoint with the current CSRF token.
    expect(calls[1]?.csrfHeader).toBe(TEST_CSRF_TOKEN);
    expectNoSecretsInStorage();
  });

  it("retry that gets a 401 also counts as confirmed", async () => {
    logoutResponses(503, 401);
    const user = userEvent.setup();
    await signInAndSignOut(user);
    await user.click(await screen.findByRole("button", { name: "Retry sign out" }));
    expect(await screen.findByRole("status")).toHaveTextContent(NORMAL_NOTICE);
  });

  it("retry gets another 503: the warning and retry stay available", async () => {
    logoutResponses(503, 503);
    const user = userEvent.setup();
    await signInAndSignOut(user);

    await user.click(await screen.findByRole("button", { name: "Retry sign out" }));

    expect(
      await screen.findByText("Still not confirmed. Check your connection and try again."),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(WARNING_TITLE);
    expect(screen.getByRole("button", { name: "Retry sign out" })).toBeEnabled();
    expect(screen.queryByText(NORMAL_NOTICE)).not.toBeInTheDocument();
    expect(logoutRequests()).toHaveLength(2);
  });

  it("a network error keeps the warning and retry", async () => {
    server.use(http.post(`${API}/auth/logout`, () => HttpResponse.error()));
    const user = userEvent.setup();
    await signInAndSignOut(user);
    expect(await screen.findByRole("alert")).toHaveTextContent(WARNING_TITLE);
    expect(screen.getByRole("button", { name: "Retry sign out" })).toBeEnabled();
  });

  it("double-clicking retry sends only one logout request at a time", async () => {
    logoutResponses(503, 503);
    const user = userEvent.setup();
    await signInAndSignOut(user);
    const retry = await screen.findByRole("button", { name: "Retry sign out" });

    await user.dblClick(retry);
    await screen.findByText("Still not confirmed. Check your connection and try again.");

    // One initial attempt + exactly one retry.
    expect(logoutRequests()).toHaveLength(2);
  });

  it("two retry clicks in the same tick (before any re-render) send one request", async () => {
    logoutResponses(503, 503);
    const user = userEvent.setup();
    await signInAndSignOut(user);
    const retry = await screen.findByRole("button", { name: "Retry sign out" });

    act(() => {
      retry.click();
      retry.click();
    });
    await screen.findByText("Still not confirmed. Check your connection and try again.");

    expect(logoutRequests()).toHaveLength(2);
  });

  it("clicking Sign out twice sends a single request", async () => {
    logoutResponses(200);
    const user = userEvent.setup();
    renderApp("/");
    await screen.findByRole("heading", { name: /^Welcome,/ });
    await user.click(screen.getByRole("button", { name: "Account menu" }));
    const item = await screen.findByRole("menuitem", { name: "Sign out" });
    // Fire two selections without waiting for the first to settle.
    act(() => {
      item.click();
      item.click();
    });
    await screen.findByRole("heading", { name: "Sign in" });
    expect(logoutRequests()).toHaveLength(1);
  });

  it("a logout request that never answers is reported as unconfirmed after the timeout", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.use(
      http.post(`${API}/auth/logout`, async () => {
        await delay("infinite");
        return HttpResponse.json({ ok: true });
      }),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp("/");
    await screen.findByRole("heading", { name: /^Welcome,/ });
    await user.click(screen.getByRole("button", { name: "Account menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOGOUT_TIMEOUT_MS + 10);
    });
    const warning = await screen.findByRole("alert");
    expect(warning).toHaveTextContent(WARNING_TITLE);
    expect(screen.queryByText(NORMAL_NOTICE)).not.toBeInTheDocument();

    // The original request is still pending: the UI says so and offers no "retry" that would only
    // wait for it. Clicking the waiting control sends nothing.
    expect(warning).toHaveTextContent(PENDING_LOGOUT_TEXT);
    expect(screen.queryByRole("button", { name: "Retry sign out" })).not.toBeInTheDocument();
    const waiting = screen.getByRole("button", { name: "Waiting for the server…" });
    expect(waiting).toBeDisabled();
    await user.click(waiting);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOGOUT_TIMEOUT_MS + 10);
    });
    expect(logoutRequests()).toHaveLength(1);
    expectNoSecretsInStorage();
  });

  describe("a request that outlives the 15 s UI timeout", () => {
    /** Logout handler whose responses are released by the test, one per request. */
    function gatedLogout() {
      const gates: ((status: number) => void)[] = [];
      server.use(
        http.post(`${API}/auth/logout`, async ({ request }) => {
          if (request.headers.get(CSRF_HEADER_NAME) !== TEST_CSRF_TOKEN) {
            return problem(403, "FORBIDDEN");
          }
          const status = await new Promise<number>((resolve) => gates.push(resolve));
          if (status === 200) return HttpResponse.json({ ok: true });
          return problem(status, status === 401 ? "SESSION_EXPIRED" : "INTERNAL_ERROR");
        }),
      );
      return {
        release: async (index: number, status: number) => {
          await waitFor(() => expect(gates[index]).toBeDefined());
          act(() => gates[index]?.(status));
        },
      };
    }

    async function signOutAndTimeOut(user: ReturnType<typeof userEvent.setup>) {
      renderApp("/");
      await screen.findByRole("heading", { name: /^Welcome,/ });
      await user.click(screen.getByRole("button", { name: "Account menu" }));
      await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LOGOUT_TIMEOUT_MS + 10);
      });
      expect(await screen.findByText(PENDING_LOGOUT_TEXT)).toBeInTheDocument();
    }

    it("later succeeds: the warning clears and the normal notice appears", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const gate = gatedLogout();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await signOutAndTimeOut(user);

      await gate.release(0, 200);

      expect(await screen.findByRole("status")).toHaveTextContent(NORMAL_NOTICE);
      expect(screen.queryByText(WARNING_TITLE)).not.toBeInTheDocument();
      expect(logoutRequests()).toHaveLength(1);
    });

    it("later returns 401: also confirmed", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const gate = gatedLogout();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await signOutAndTimeOut(user);
      await gate.release(0, 401);
      expect(await screen.findByRole("status")).toHaveTextContent(NORMAL_NOTICE);
    });

    it("later fails: a genuine retry becomes available and sends a new POST", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const gate = gatedLogout();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await signOutAndTimeOut(user);

      await gate.release(0, 503);

      const retry = await screen.findByRole("button", { name: "Retry sign out" });
      expect(retry).toBeEnabled();
      expect(screen.queryByText(PENDING_LOGOUT_TEXT)).not.toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent(WARNING_TITLE);
      expect(logoutRequests()).toHaveLength(1);

      await user.click(retry);
      await waitFor(() => expect(logoutRequests()).toHaveLength(2));
      expect(logoutRequests()[1]?.csrfHeader).toBe(TEST_CSRF_TOKEN);
      // While the new request waits, the UI shows it as pending, not as another retry.
      expect(await screen.findByText(PENDING_LOGOUT_TEXT)).toBeInTheDocument();

      await gate.release(1, 200);
      expect(await screen.findByRole("status")).toHaveTextContent(NORMAL_NOTICE);
      expectNoSecretsInStorage();
    });
  });
});
