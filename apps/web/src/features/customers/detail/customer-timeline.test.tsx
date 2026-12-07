import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TimelineItem } from "@ghar/contracts";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { CUSTOMER_ONE, customerDetail } from "@/test/customer-fixtures";
import { API, customerDefaultHandlers } from "@/test/msw/customer-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

registerMswLifecycle();

const DETAIL_PATH = `/sales/customers/${CUSTOMER_ONE}`;
const TIMELINE = `${API}/customers/${CUSTOMER_ONE}/timeline`;
const asha = { employeeId: "0193a9f2-6c1e-7b3a-9f00-000000000001", name: "Asha Rao" };
const ravi = { employeeId: "0193a9f2-6c1e-7b3a-9f00-000000000002", name: "Ravi Menon" };
const CURSOR = "t1_mjz9p4g0_0193a9f26c1e7b3a9f000000000000b2";

function ev(n: number, t: Pick<TimelineItem, "type" | "data">, minute = 60 - n): TimelineItem {
  return {
    id: `0193a9f2-6c1e-7b3a-9f00-0000000000${String(n).padStart(2, "0")}`,
    occurredAt: `2026-12-07T08:${String(minute).padStart(2, "0")}:00.000Z`,
    actor: asha,
    enquiryId: null,
    ...t,
  } as TimelineItem;
}

function serve(timeline: Parameters<typeof http.get>[1]) {
  // The first matching handler wins: the test's timeline goes before the empty default.
  server.use(
    http.get(TIMELINE, timeline),
    http.get(`${API}/customers/${CUSTOMER_ONE}`, () => HttpResponse.json(customerDetail())),
    ...customerDefaultHandlers(),
  );
}

async function activity() {
  renderApp(DETAIL_PATH);
  return screen.findByRole("region", { name: "Activity" });
}

describe("customer timeline", () => {
  it("renders the server's items newest first with actor and IST time", async () => {
    serve(() =>
      HttpResponse.json({
        items: [
          ev(1, { type: "customer.owner_changed", data: { from: asha, to: ravi } }),
          ev(2, {
            type: "customer.created",
            data: { displayName: "Meera Kapoor", type: "INDIVIDUAL" },
          }),
        ],
        nextCursor: null,
      }),
    );
    const region = await activity();
    const rows = await within(region).findAllByRole("listitem");
    expect(rows.map((r) => r.querySelector("p")?.textContent)).toEqual([
      "Changed the owner from Asha Rao to Ravi Menon",
      "Created the customer Meera Kapoor (Individual)",
    ]);
    expect(rows[0]).toHaveTextContent("Asha Rao · 07 Dec 2026, 14:29 IST");
    expect(within(region).queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });

  it("shows the empty state", async () => {
    serve(() => HttpResponse.json({ items: [], nextCursor: null }));
    const region = await activity();
    expect(await within(region).findByText("No activity yet.")).toBeInTheDocument();
  });

  it("pages with the opaque cursor and appends the next page", async () => {
    const seen: (string | null)[] = [];
    serve(({ request }) => {
      const cursor = new URL(request.url).searchParams.get("cursor");
      seen.push(cursor);
      return HttpResponse.json(
        cursor === CURSOR
          ? { items: [ev(3, { type: "customer.archived", data: {} })], nextCursor: null }
          : { items: [ev(1, { type: "customer.restored", data: {} })], nextCursor: CURSOR },
      );
    });
    const region = await activity();
    await within(region).findByText("Restored the customer");
    await userEvent.click(within(region).getByRole("button", { name: "Show more" }));
    expect(await within(region).findByText("Archived the customer")).toBeInTheDocument();
    expect(within(region).getAllByRole("listitem")).toHaveLength(2);
    expect(within(region).queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    expect(seen).toEqual([null, CURSOR]);
  });

  it("a failed first load shows the error with Retry, and Retry recovers", async () => {
    let calls = 0;
    serve(() => {
      calls++;
      // The app retries a failed query twice (lib/query-client.ts): fail all three attempts.
      return calls <= 3
        ? problem(500, "INTERNAL_ERROR")
        : HttpResponse.json({
            items: [ev(1, { type: "customer.archived", data: {} })],
            nextCursor: null,
          });
    });
    const region = await activity();
    await userEvent.click(
      await within(region).findByRole("button", { name: "Retry" }, { timeout: 8000 }),
    );
    expect(await within(region).findByText("Archived the customer")).toBeInTheDocument();
  });

  it("a failed next page keeps the loaded items and lets the user try again", async () => {
    let failures = 0;
    serve(({ request }) => {
      if (new URL(request.url).searchParams.get("cursor") === CURSOR) {
        if (failures < 3) {
          failures++;
          return problem(500, "INTERNAL_ERROR");
        }
        return HttpResponse.json({
          items: [ev(3, { type: "customer.archived", data: {} })],
          nextCursor: null,
        });
      }
      return HttpResponse.json({
        items: [ev(1, { type: "customer.restored", data: {} })],
        nextCursor: CURSOR,
      });
    });
    const region = await activity();
    await within(region).findByText("Restored the customer");
    await userEvent.click(within(region).getByRole("button", { name: "Show more" }));
    expect(
      await within(region).findByText("Could not load more activity.", {}, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(within(region).getByText("Restored the customer")).toBeInTheDocument();
    await userEvent.click(within(region).getByRole("button", { name: "Show more" }));
    expect(await within(region).findByText("Archived the customer")).toBeInTheDocument();
  });

  it("a 403 or 404 from the timeline shows the shared access states, not data", async () => {
    serve(() => problem(404, "NOT_FOUND"));
    let region = await activity();
    expect(await within(region).findByText("Not found or no access.")).toBeInTheDocument();
    server.use(http.get(TIMELINE, () => problem(403, "PERMISSION_DENIED")));
    renderApp(DETAIL_PATH);
    region = (await screen.findAllByRole("region", { name: "Activity" })).at(-1) as HTMLElement;
    expect(
      await within(region).findByRole("heading", { level: 2, name: /access/i }),
    ).toBeInTheDocument();
  });

  it("a response that breaks the contract (extra field) is an error, never rendered", async () => {
    serve(() =>
      HttpResponse.json({
        items: [{ ...ev(1, { type: "customer.archived", data: {} }), sensitivity: "COST" }],
        nextCursor: null,
      }),
    );
    const region = await activity();
    expect(
      await within(region).findByRole("button", { name: "Retry" }, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(within(region).queryByText("Archived the customer")).not.toBeInTheDocument();
    expect(region).not.toHaveTextContent("COST");
  });
});
