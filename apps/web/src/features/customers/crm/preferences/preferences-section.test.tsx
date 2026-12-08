import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { preferences } from "@/test/crm-fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle } from "@/test/msw/server";
import { PREFERENCES_CONFLICT_MESSAGE } from "../crm-messages";
import { openCustomer, PREFERENCES_URL, serveCustomer, serveUserWith } from "../crm-test-helpers";

registerMswLifecycle();

async function preferencesSection() {
  await openCustomer();
  return screen.findByRole("region", { name: "Travel preferences" });
}

const SAVED = preferences({
  hotelCategory: "FOUR_STAR",
  mealPlan: "CP",
  dietary: ["VEGETARIAN", "JAIN"],
  dietaryNotes: "No onion or garlic",
  interests: ["Heritage walks", "Wildlife"],
  remarks: "Prefers early check-in.",
  version: 4,
  updatedAt: "2026-12-05T08:30:00.000Z",
  updatedBy: { employeeId: "0193a9f2-6c1e-7b3a-9f00-000000000009", name: "Ravi Kumar" },
});

describe("preferences section", () => {
  it("shows a loading state while the preferences load", async () => {
    serveCustomer([
      http.get(PREFERENCES_URL, async () => {
        await delay("infinite");
        return HttpResponse.json(preferences());
      }),
    ]);
    await openCustomer();
    expect(screen.getByRole("status", { name: "Loading preferences" })).toBeInTheDocument();
  });

  it("shows the empty state before the first save, with an add action", async () => {
    serveCustomer();
    const section = await preferencesSection();
    expect(await within(section).findByText("No preferences saved yet.")).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Add preferences" })).toBeInTheDocument();
  });

  it("shows an error with Retry, and recovers when the retry succeeds", async () => {
    let calls = 0;
    serveCustomer([
      http.get(PREFERENCES_URL, () => {
        calls += 1;
        if (calls <= 3) return problem(500, "INTERNAL_ERROR");
        return HttpResponse.json(SAVED);
      }),
    ]);
    const user = userEvent.setup();
    await openCustomer();
    const section = await screen.findByRole("region", { name: "Travel preferences" });
    await user.click(
      await within(section).findByRole("button", { name: "Retry" }, { timeout: 8000 }),
    );
    expect(
      await within(section).findByText("Heritage walks, Wildlife", {}, { timeout: 8000 }),
    ).toBeInTheDocument();
  });

  it("shows the saved values, the dietary needs and who last saved them", async () => {
    serveCustomer([http.get(PREFERENCES_URL, () => HttpResponse.json(SAVED))]);
    const section = await preferencesSection();
    expect(await within(section).findByText("4-star")).toBeInTheDocument();
    expect(within(section).getByText("Vegetarian, Jain")).toBeInTheDocument();
    expect(within(section).getByText("No onion or garlic")).toBeInTheDocument();
    expect(within(section).getByText(/Last saved by Ravi Kumar/)).toBeInTheDocument();
  });

  it("saves the whole set with the version it was loaded at", async () => {
    let put: unknown;
    serveCustomer([
      http.get(PREFERENCES_URL, () => HttpResponse.json(SAVED)),
      http.put(PREFERENCES_URL, async ({ request }) => {
        put = await request.json();
        return HttpResponse.json(preferences({ ...SAVED, version: 5 }));
      }),
    ]);
    const user = userEvent.setup();
    const section = await preferencesSection();
    await user.click(await within(section).findByRole("button", { name: "Edit preferences" }));
    const form = within(section).getByRole("form", { name: "Edit travel preferences" });
    await user.selectOptions(within(form).getByLabelText("Room preference"), "SUITE");
    await user.click(within(form).getByRole("checkbox", { name: "Jain" }));
    await user.click(within(form).getByRole("button", { name: "Save preferences" }));
    await waitFor(() => expect(put).toBeDefined());
    expect(put).toEqual({
      expectedVersion: 4,
      hotelCategory: "FOUR_STAR",
      roomPreference: "SUITE",
      mealPlan: "CP",
      dietary: ["VEGETARIAN"],
      dietaryNotes: "No onion or garlic",
      transport: null,
      interests: ["Heritage walks", "Wildlife"],
      remarks: "Prefers early check-in.",
    });
  });

  it("sends expectedVersion 0 for the first save", async () => {
    let put: unknown;
    serveCustomer([
      http.put(PREFERENCES_URL, async ({ request }) => {
        put = await request.json();
        return HttpResponse.json(preferences({ version: 1 }));
      }),
    ]);
    const user = userEvent.setup();
    const section = await preferencesSection();
    await user.click(await within(section).findByRole("button", { name: "Add preferences" }));
    const form = within(section).getByRole("form", { name: "Edit travel preferences" });
    await user.type(within(form).getByLabelText("Remarks"), "Vegetarian meals only");
    await user.click(within(form).getByRole("button", { name: "Save preferences" }));
    await waitFor(() => expect(put).toBeDefined());
    expect(put).toMatchObject({
      expectedVersion: 0,
      remarks: "Vegetarian meals only",
      interests: [],
    });
  });

  it("allows up to 10 interests and then hides Add interest", async () => {
    const ten = Array.from({ length: 10 }, (_, i) => `Interest ${i + 1}`);
    serveCustomer([
      http.get(PREFERENCES_URL, () =>
        HttpResponse.json(preferences({ ...SAVED, interests: ten, version: 2 })),
      ),
    ]);
    const user = userEvent.setup();
    const section = await preferencesSection();
    await user.click(await within(section).findByRole("button", { name: "Edit preferences" }));
    const form = within(section).getByRole("form", { name: "Edit travel preferences" });
    expect(within(form).queryByRole("button", { name: "Add interest" })).not.toBeInTheDocument();
  });

  it("shows a clear message on a 409 and a reload action", async () => {
    serveCustomer([
      http.get(PREFERENCES_URL, () => HttpResponse.json(SAVED)),
      http.put(PREFERENCES_URL, () => problem(409, "VERSION_CONFLICT", { currentRevision: "5" })),
    ]);
    const user = userEvent.setup();
    const section = await preferencesSection();
    await user.click(await within(section).findByRole("button", { name: "Edit preferences" }));
    const form = within(section).getByRole("form", { name: "Edit travel preferences" });
    await user.click(within(form).getByRole("button", { name: "Save preferences" }));
    expect(await within(form).findByText(PREFERENCES_CONFLICT_MESSAGE)).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Reload latest" })).toBeInTheDocument();
  });

  it("hides the edit control without customers.edit", async () => {
    serveUserWith(["customers.view"]);
    serveCustomer([http.get(PREFERENCES_URL, () => HttpResponse.json(SAVED))]);
    const section = await preferencesSection();
    expect(await within(section).findByText("Vegetarian, Jain")).toBeInTheDocument();
    expect(
      within(section).queryByRole("button", { name: "Edit preferences" }),
    ).not.toBeInTheDocument();
  });
});
