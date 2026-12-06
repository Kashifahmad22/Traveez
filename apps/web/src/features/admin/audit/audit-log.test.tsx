import { screen, waitFor, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { auditEvent, RIYA_ID } from "@/test/admin-fixtures";
import { makeGrantedUser } from "@/test/fixtures";
import { adminDefaultHandlers, API } from "@/test/msw/admin-handlers";
import { problem } from "@/test/msw/problems";
import { recordedRequests, resetRecordedRequests } from "@/test/msw/handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { FORBIDDEN_MESSAGE } from "@/components/states/forbidden-state";

registerMswLifecycle();

const AUDIT_URL = `${API}/audit-logs`;
const DETAILS_PERMISSIONS = /^Details: Permissions changed/;

describe("audit log", () => {
  it("shows the forbidden state for a non-owner and sends no audit request", async () => {
    server.use(...adminDefaultHandlers());
    server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(["employees.view"]))));
    resetRecordedRequests();
    renderApp("/team/audit");

    expect(await screen.findByRole("alert")).toHaveTextContent(FORBIDDEN_MESSAGE);
    expect(recordedRequests.some((request) => request.url.includes("/audit-logs"))).toBe(false);
  });

  it("renders owner events with humanised action, category and actor", async () => {
    server.use(...adminDefaultHandlers());
    renderApp("/team/audit");

    expect(await screen.findByRole("heading", { name: "Audit log" })).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Audit events" });
    expect(within(table).getByText("Permissions changed")).toBeInTheDocument();
    expect(within(table).getByText("Asha Verma")).toBeInTheDocument();
    expect(within(table).getByText("Quarterly review")).toBeInTheDocument();
  });

  it("writes filters to the query string and sends them to the API", async () => {
    server.use(...adminDefaultHandlers());
    const urls: string[] = [];
    server.use(
      http.get(AUDIT_URL, ({ request }) => {
        urls.push(request.url);
        return HttpResponse.json({ items: [auditEvent()], nextCursor: null });
      }),
    );
    const user = userEvent.setup();
    renderApp("/team/audit");
    await screen.findByRole("table", { name: "Audit events" });

    await user.selectOptions(screen.getByLabelText("Category"), "permissions");
    await waitFor(() => expect(urls.at(-1)).toContain("category=permissions"));
    await user.selectOptions(screen.getByLabelText("Action"), "PERMISSIONS_CHANGED");
    await waitFor(() => expect(urls.at(-1)).toContain("action=PERMISSIONS_CHANGED"));
    fireEvent.change(screen.getByLabelText("From (IST)"), { target: { value: "2026-12-01" } });
    fireEvent.change(screen.getByLabelText("To (IST)"), { target: { value: "2026-12-04" } });
    await waitFor(() => expect(urls.at(-1)).toContain("to=2026-12-04T18%3A29%3A59.999Z"));
    expect(urls.at(-1)).toContain("from=2026-11-30T18%3A30%3A00.000Z");
    expect(window.location.search).toContain("category=permissions");
  });

  it("appends the next page when Load more is pressed", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(AUDIT_URL, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        if (cursor === "cursor-2") {
          return HttpResponse.json({
            items: [
              auditEvent({
                id: "01970000-0000-7000-8000-000000000099",
                action: "LOGOUT",
                category: "authentication",
                module: null,
                actorName: null,
                reason: "Second page row",
              }),
            ],
            nextCursor: null,
          });
        }
        return HttpResponse.json({
          items: [auditEvent({ reason: "First page row" })],
          nextCursor: "cursor-2",
        });
      }),
    );
    const user = userEvent.setup();
    renderApp("/team/audit");
    expect(await screen.findByText("First page row")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Second page row")).toBeInTheDocument();
    expect(screen.getByText("First page row")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("shows before and after as text, so script content is never executed", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(AUDIT_URL, () =>
        HttpResponse.json({
          items: [
            auditEvent({
              before: { note: "plain" },
              after: { note: "<script>window.__pwned = true</script>" },
            }),
          ],
          nextCursor: null,
        }),
      ),
    );
    const user = userEvent.setup();
    renderApp("/team/audit");
    await user.click(await screen.findByRole("button", { name: DETAILS_PERMISSIONS }));

    const dialog = await screen.findByRole("dialog", { name: "Permissions changed" });
    expect(within(dialog).getAllByText(/<script>window\.__pwned/).length).toBeGreaterThan(0);
    expect(dialog.querySelector("script")).toBeNull();
    expect(dialog.querySelectorAll("pre").length).toBe(2);
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();
  });

  it("does not show a changed-field table for PERMISSIONS_CHANGED, only JSON", async () => {
    server.use(...adminDefaultHandlers());
    const user = userEvent.setup();
    renderApp("/team/audit");
    await user.click(await screen.findByRole("button", { name: DETAILS_PERMISSIONS }));
    const dialog = await screen.findByRole("dialog", { name: "Permissions changed" });
    expect(within(dialog).queryByRole("table", { name: "Changed fields" })).not.toBeInTheDocument();
    expect(within(dialog).getByText(/"maxDiscountBps": 1000/)).toBeInTheDocument();
  });

  it("shows the empty state when no events match", async () => {
    server.use(...adminDefaultHandlers());
    server.use(http.get(AUDIT_URL, () => HttpResponse.json({ items: [], nextCursor: null })));
    renderApp("/team/audit");
    expect(await screen.findByText("No audit events match these filters.")).toBeInTheDocument();
  });

  it("shows the forbidden state when the API refuses the list", async () => {
    server.use(...adminDefaultHandlers());
    server.use(http.get(AUDIT_URL, () => problem(403, "FORBIDDEN")));
    renderApp("/team/audit");
    expect(await screen.findByRole("alert")).toHaveTextContent(FORBIDDEN_MESSAGE);
  });

  it("shows the loading state while the first page is pending", async () => {
    server.use(...adminDefaultHandlers());
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(AUDIT_URL, async () => {
        await gate;
        return HttpResponse.json({ items: [], nextCursor: null });
      }),
    );
    renderApp("/team/audit");
    expect(await screen.findByRole("status", { name: "Loading audit events" })).toBeInTheDocument();
    release();
    expect(await screen.findByText("No audit events match these filters.")).toBeInTheDocument();
  });

  it("shows an error with Retry, and recovers when retried", async () => {
    server.use(...adminDefaultHandlers());
    let calls = 0;
    server.use(
      http.get(AUDIT_URL, () => {
        calls += 1;
        if (calls <= 3) return problem(500, "INTERNAL_ERROR");
        return HttpResponse.json({
          items: [auditEvent({ reason: "Recovered row" })],
          nextCursor: null,
        });
      }),
    );
    const user = userEvent.setup();
    renderApp("/team/audit");
    const alert = await screen.findByRole("alert", {}, { timeout: 8000 });
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Recovered row", {}, { timeout: 3000 })).toBeInTheDocument();
  }, 15000);

  it("sends the employee filter from the URL as employeeId", async () => {
    server.use(...adminDefaultHandlers());
    const urls: string[] = [];
    server.use(
      http.get(AUDIT_URL, ({ request }) => {
        urls.push(request.url);
        return HttpResponse.json({ items: [auditEvent()], nextCursor: null });
      }),
    );
    renderApp(`/team/audit?employee=${RIYA_ID}`);
    await screen.findByRole("table", { name: "Audit events" });
    expect(urls.at(-1)).toContain(`employeeId=${RIYA_ID}`);
  });
});
