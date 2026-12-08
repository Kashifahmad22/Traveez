import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { uid } from "@/test/admin-fixtures";
import { traveller, TRAVELLER_ONE, TRAVELLER_TWO } from "@/test/crm-fixtures";
import { API } from "@/test/msw/customer-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle } from "@/test/msw/server";
import { TRAVELLER_LIMIT_MESSAGE } from "../crm-messages";
import { openCustomer, serveCustomer, serveUserWith, TRAVELLERS_URL } from "../crm-test-helpers";

registerMswLifecycle();

async function travellersSection() {
  await openCustomer();
  return screen.findByRole("region", { name: "Travellers" });
}

describe("travellers section", () => {
  it("shows a loading state while the list loads", async () => {
    serveCustomer([
      http.get(TRAVELLERS_URL, async () => {
        await delay("infinite");
        return HttpResponse.json({ items: [] });
      }),
    ]);
    await openCustomer();
    expect(screen.getByRole("status", { name: "Loading travellers" })).toBeInTheDocument();
  });

  it("shows the empty state when the customer has no travellers", async () => {
    serveCustomer();
    const section = await travellersSection();
    expect(
      await within(section).findByText("No active travellers recorded yet."),
    ).toBeInTheDocument();
  });

  it("shows an error with Retry, and recovers when the retry succeeds", async () => {
    let calls = 0;
    serveCustomer([
      http.get(TRAVELLERS_URL, () => {
        calls += 1;
        if (calls <= 3) return problem(500, "INTERNAL_ERROR");
        return HttpResponse.json({ items: [traveller()] });
      }),
    ]);
    const user = userEvent.setup();
    const section = await travellersSection();
    await user.click(
      await within(section).findByRole("button", { name: "Retry" }, { timeout: 8000 }),
    );
    expect(
      await within(section).findByText("Anaya Kapoor", {}, { timeout: 8000 }),
    ).toBeInTheDocument();
  });

  it("adds a traveller and refreshes the list", async () => {
    const items = [traveller()];
    let posted: unknown;
    serveCustomer([
      http.get(TRAVELLERS_URL, () => HttpResponse.json({ items })),
      http.post(TRAVELLERS_URL, async ({ request }) => {
        posted = await request.json();
        const created = traveller({
          id: uid(302),
          name: "Ravi Kumar",
          relation: "SPOUSE",
          dob: null,
          gender: null,
          nationality: "IN",
          allowedActions: ["edit", "archive"],
        });
        items.push(created);
        return HttpResponse.json(created, { status: 201 });
      }),
    ]);
    const user = userEvent.setup();
    const section = await travellersSection();
    await user.click(within(section).getByRole("button", { name: "Add traveller" }));
    const form = within(section).getByRole("form", { name: "Add traveller" });
    await user.type(within(form).getByLabelText("Name"), "Ravi Kumar");
    await user.selectOptions(within(form).getByLabelText("Relation"), "SPOUSE");
    await user.type(within(form).getByLabelText(/Nationality/), "in");
    await user.click(within(form).getByRole("button", { name: "Add traveller" }));

    expect(await within(section).findByText("Ravi Kumar")).toBeInTheDocument();
    expect(posted).toEqual({ name: "Ravi Kumar", relation: "SPOUSE", nationality: "IN" });
  });

  it("asks for a name and relation before sending anything", async () => {
    let posted = false;
    serveCustomer([
      http.post(TRAVELLERS_URL, () => {
        posted = true;
        return HttpResponse.json({}, { status: 500 });
      }),
    ]);
    const user = userEvent.setup();
    const section = await travellersSection();
    await user.click(within(section).getByRole("button", { name: "Add traveller" }));
    const form = within(section).getByRole("form", { name: "Add traveller" });
    await user.click(within(form).getByRole("button", { name: "Add traveller" }));
    expect(await within(form).findByText("Enter the traveller's name.")).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it("shows the traveller limit as a clear message", async () => {
    serveCustomer([
      http.post(TRAVELLERS_URL, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "traveller_limit_reached", message: "Limit reached" }],
        }),
      ),
    ]);
    const user = userEvent.setup();
    const section = await travellersSection();
    await user.click(within(section).getByRole("button", { name: "Add traveller" }));
    const form = within(section).getByRole("form", { name: "Add traveller" });
    await user.type(within(form).getByLabelText("Name"), "Extra Person");
    await user.selectOptions(within(form).getByLabelText("Relation"), "FRIEND");
    await user.click(within(form).getByRole("button", { name: "Add traveller" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent(TRAVELLER_LIMIT_MESSAGE);
  });

  it("edits a traveller with the version it was loaded at", async () => {
    let patched: unknown;
    const items = [traveller()];
    serveCustomer([
      http.get(TRAVELLERS_URL, () => HttpResponse.json({ items })),
      http.patch(`${API}/travellers/${TRAVELLER_ONE}`, async ({ request }) => {
        patched = await request.json();
        const saved = traveller({ name: "Anaya K.", version: 2 });
        items.splice(0, items.length, saved);
        return HttpResponse.json(saved);
      }),
    ]);
    const user = userEvent.setup();
    const section = await travellersSection();
    await user.click(await within(section).findByRole("button", { name: "Edit Anaya Kapoor" }));
    const form = within(section).getByRole("form", { name: "Edit Anaya Kapoor" });
    const name = within(form).getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Anaya K.");
    await user.click(within(form).getByRole("button", { name: "Save traveller" }));
    expect(await within(section).findByText("Anaya K.")).toBeInTheDocument();
    expect(patched).toEqual({
      expectedVersion: 1,
      name: "Anaya K.",
      relation: "CHILD",
      dob: "2015-04-12",
      gender: "FEMALE",
      nationality: "IN",
    });
  });

  it("shows only the actions the server allows", async () => {
    serveCustomer([
      http.get(TRAVELLERS_URL, () =>
        HttpResponse.json({ items: [traveller({ allowedActions: [] })] }),
      ),
    ]);
    const section = await travellersSection();
    expect(await within(section).findByText("Anaya Kapoor")).toBeInTheDocument();
    expect(within(section).queryByRole("button", { name: /Edit Anaya/ })).not.toBeInTheDocument();
    expect(
      within(section).queryByRole("button", { name: /Archive Anaya/ }),
    ).not.toBeInTheDocument();
  });

  it("archives and restores travellers, with archived ones behind the toggle", async () => {
    const archivedOne = traveller({
      id: TRAVELLER_TWO,
      name: "Old Guest",
      archived: true,
      allowedActions: ["restore"],
      version: 3,
    });
    const requested: string[] = [];
    let restoredBody: unknown;
    serveCustomer([
      http.get(TRAVELLERS_URL, ({ request }) => {
        const includeArchived = new URL(request.url).searchParams.get("includeArchived");
        requested.push(includeArchived ?? "none");
        return HttpResponse.json({
          items: includeArchived === "true" ? [traveller(), archivedOne] : [traveller()],
        });
      }),
      http.post(`${API}/travellers/${TRAVELLER_ONE}/archive`, () =>
        HttpResponse.json(traveller({ archived: true, version: 2, allowedActions: ["restore"] })),
      ),
      http.post(`${API}/travellers/${TRAVELLER_TWO}/restore`, async ({ request }) => {
        restoredBody = await request.json();
        return HttpResponse.json(traveller({ id: TRAVELLER_TWO, name: "Old Guest", version: 4 }));
      }),
    ]);
    const user = userEvent.setup();
    const section = await travellersSection();
    await user.click(await within(section).findByRole("button", { name: "Archive Anaya Kapoor" }));
    await user.click(within(section).getByRole("checkbox", { name: "Show archived" }));
    expect(await within(section).findByText("Old Guest")).toBeInTheDocument();
    expect(within(section).getByText("Archived")).toBeInTheDocument();
    expect(requested).toContain("true");
    await user.click(within(section).getByRole("button", { name: "Restore Old Guest" }));
    await waitFor(() => expect(restoredBody).toEqual({ expectedVersion: 3 }));
  });

  it("hides Add traveller without customers.edit", async () => {
    serveUserWith(["customers.view"]);
    serveCustomer([http.get(TRAVELLERS_URL, () => HttpResponse.json({ items: [traveller()] }))]);
    const section = await travellersSection();
    expect(await within(section).findByText("Anaya Kapoor")).toBeInTheDocument();
    expect(
      within(section).queryByRole("button", { name: "Add traveller" }),
    ).not.toBeInTheDocument();
  });

  it("shows a refused request inside its own section, without breaking the page", async () => {
    serveCustomer([http.get(TRAVELLERS_URL, () => problem(403, "FORBIDDEN"))]);
    await openCustomer();
    const section = await screen.findByRole("region", { name: "Travellers" });
    expect(
      await within(section).findByText("You do not have permission for this action."),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Meera Kapoor" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Travel preferences" })).toBeInTheDocument();
  });
});
