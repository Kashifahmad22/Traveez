import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { cursorPage, interaction, INTERACTION_TWO } from "@/test/crm-fixtures";
import { uid } from "@/test/admin-fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle } from "@/test/msw/server";
import { openCustomer, INTERACTIONS_URL, serveCustomer, serveUserWith } from "../crm-test-helpers";

registerMswLifecycle();

async function interactionsSection() {
  await openCustomer();
  return screen.findByRole("region", { name: "Interactions" });
}

describe("interactions section", () => {
  it("shows a loading state while the log loads", async () => {
    serveCustomer([
      http.get(INTERACTIONS_URL, async () => {
        await delay("infinite");
        return HttpResponse.json(cursorPage([]));
      }),
    ]);
    await openCustomer();
    expect(screen.getByRole("status", { name: "Loading interactions" })).toBeInTheDocument();
  });

  it("shows the empty state when nothing is logged", async () => {
    serveCustomer();
    const section = await interactionsSection();
    expect(await within(section).findByText("No interactions logged yet.")).toBeInTheDocument();
  });

  it("shows an error with Retry, and recovers when the retry succeeds", async () => {
    let calls = 0;
    serveCustomer([
      http.get(INTERACTIONS_URL, () => {
        calls += 1;
        if (calls <= 3) return problem(500, "INTERNAL_ERROR");
        return HttpResponse.json(cursorPage([interaction()]));
      }),
    ]);
    const user = userEvent.setup();
    const section = await interactionsSection();
    await user.click(
      await within(section).findByRole("button", { name: "Retry" }, { timeout: 8000 }),
    );
    expect(
      await within(section).findByText("Asked about Goa dates for March.", {}, { timeout: 8000 }),
    ).toBeInTheDocument();
  });

  it("loads the next page with the cursor the server returned", async () => {
    const cursors: (string | null)[] = [];
    serveCustomer([
      http.get(INTERACTIONS_URL, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        cursors.push(cursor);
        return HttpResponse.json(
          cursor === null
            ? cursorPage([interaction()], "t1_abc_0193a9f26c1e7b3a9f000000000001")
            : cursorPage([interaction({ id: INTERACTION_TWO, summary: "Older call" })], null),
        );
      }),
    ]);
    const user = userEvent.setup();
    const section = await interactionsSection();
    await user.click(
      await within(section).findByRole("button", { name: "Show more interactions" }),
    );
    expect(await within(section).findByText("Older call")).toBeInTheDocument();
    expect(cursors).toEqual([null, "t1_abc_0193a9f26c1e7b3a9f000000000001"]);
    expect(within(section).queryByRole("button", { name: "Show more interactions" })).toBeNull();
  });

  it("logs an interaction and refreshes the list", async () => {
    const items = [interaction()];
    let posted: Record<string, unknown> | undefined;
    serveCustomer([
      http.get(INTERACTIONS_URL, () => HttpResponse.json(cursorPage(items))),
      http.post(INTERACTIONS_URL, async ({ request }) => {
        posted = (await request.json()) as Record<string, unknown>;
        const created = interaction({
          id: uid(322),
          channel: "WHATSAPP",
          direction: "OUTBOUND",
          summary: "Sent the Goa itinerary.",
        });
        items.unshift(created);
        return HttpResponse.json(created, { status: 201 });
      }),
    ]);
    const user = userEvent.setup();
    const section = await interactionsSection();
    await user.click(within(section).getByRole("button", { name: "Log interaction" }));
    const form = within(section).getByRole("form", { name: "Log interaction" });
    await user.selectOptions(within(form).getByLabelText("Channel"), "WHATSAPP");
    await user.selectOptions(within(form).getByLabelText("Direction"), "OUTBOUND");
    await user.type(within(form).getByLabelText("Summary"), "Sent the Goa itinerary.");
    await user.click(within(form).getByRole("button", { name: "Log interaction" }));

    expect(await within(section).findByText("Sent the Goa itinerary.")).toBeInTheDocument();
    expect(posted).toMatchObject({
      channel: "WHATSAPP",
      direction: "OUTBOUND",
      summary: "Sent the Goa itinerary.",
    });
    expect(typeof posted?.occurredAt).toBe("string");
    expect(String(posted?.occurredAt)).toMatch(/Z$/);
  });

  it("rejects a time in the future, using the contract's message", async () => {
    let posted = false;
    serveCustomer([
      http.post(INTERACTIONS_URL, () => {
        posted = true;
        return HttpResponse.json({}, { status: 500 });
      }),
    ]);
    const user = userEvent.setup();
    const section = await interactionsSection();
    await user.click(within(section).getByRole("button", { name: "Log interaction" }));
    const form = within(section).getByRole("form", { name: "Log interaction" });
    await user.selectOptions(within(form).getByLabelText("Channel"), "CALL");
    await user.selectOptions(within(form).getByLabelText("Direction"), "INBOUND");
    await user.type(within(form).getByLabelText("Summary"), "Planned call");
    fireEvent.change(within(form).getByLabelText("When"), {
      target: { value: "2099-01-01T10:00" },
    });
    await user.click(within(form).getByRole("button", { name: "Log interaction" }));
    expect(await within(form).findByText("Cannot be in the future")).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it("has no edit control, because interactions are immutable", async () => {
    serveCustomer([
      http.get(INTERACTIONS_URL, () => HttpResponse.json(cursorPage([interaction()]))),
    ]);
    const section = await interactionsSection();
    expect(
      await within(section).findByText("Asked about Goa dates for March."),
    ).toBeInTheDocument();
    expect(within(section).queryByRole("button", { name: /edit/i })).not.toBeInTheDocument();
  });

  it("hides the log action without crm.create", async () => {
    serveUserWith(["customers.view", "crm.view"]);
    serveCustomer([
      http.get(INTERACTIONS_URL, () => HttpResponse.json(cursorPage([interaction()]))),
    ]);
    const section = await interactionsSection();
    expect(
      await within(section).findByText("Asked about Goa dates for March."),
    ).toBeInTheDocument();
    expect(
      within(section).queryByRole("button", { name: "Log interaction" }),
    ).not.toBeInTheDocument();
  });
});
