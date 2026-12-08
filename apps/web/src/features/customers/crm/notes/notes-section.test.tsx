import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { cursorPage, note, NOTE_ONE, NOTE_TWO } from "@/test/crm-fixtures";
import { uid } from "@/test/admin-fixtures";
import { API } from "@/test/msw/customer-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle } from "@/test/msw/server";
import { NOTE_NOT_EDITABLE_MESSAGE } from "../crm-messages";
import { NOTES_URL, openCustomer, serveCustomer, serveUserWith } from "../crm-test-helpers";

registerMswLifecycle();

async function notesSection() {
  await openCustomer();
  return screen.findByRole("region", { name: "Notes" });
}

describe("notes section", () => {
  it("shows a loading state while the notes load", async () => {
    serveCustomer([
      http.get(NOTES_URL, async () => {
        await delay("infinite");
        return HttpResponse.json(cursorPage([]));
      }),
    ]);
    await openCustomer();
    expect(screen.getByRole("status", { name: "Loading notes" })).toBeInTheDocument();
  });

  it("shows the empty state when there are no notes", async () => {
    serveCustomer();
    const section = await notesSection();
    expect(await within(section).findByText("No notes yet.")).toBeInTheDocument();
  });

  it("shows an error with Retry, and recovers when the retry succeeds", async () => {
    let calls = 0;
    serveCustomer([
      http.get(NOTES_URL, () => {
        calls += 1;
        if (calls <= 3) return problem(500, "INTERNAL_ERROR");
        return HttpResponse.json(cursorPage([note()]));
      }),
    ]);
    const user = userEvent.setup();
    const section = await notesSection();
    await user.click(
      await within(section).findByRole("button", { name: "Retry" }, { timeout: 8000 }),
    );
    expect(
      await within(section).findByText("Prefers a late check-out.", {}, { timeout: 8000 }),
    ).toBeInTheDocument();
  });

  it("marks a PRIVATE note with a Private badge and a RECORD note as Team", async () => {
    serveCustomer([
      http.get(NOTES_URL, () =>
        HttpResponse.json(
          cursorPage([
            note({ id: NOTE_ONE, visibility: "PRIVATE", body: "Budget is tight." }),
            note({ id: NOTE_TWO, visibility: "RECORD", body: "Prefers aisle seats." }),
          ]),
        ),
      ),
    ]);
    const section = await notesSection();
    const privateNote = (await within(section).findByText("Budget is tight.")).closest("li");
    const teamNote = within(section).getByText("Prefers aisle seats.").closest("li");
    expect(privateNote).not.toBeNull();
    expect(within(privateNote as HTMLElement).getByText("Private")).toBeInTheDocument();
    expect(within(teamNote as HTMLElement).getByText("Team")).toBeInTheDocument();
    expect(within(teamNote as HTMLElement).queryByText("Private")).not.toBeInTheDocument();
  });

  it("loads the next page with the cursor the server returned", async () => {
    const cursors: (string | null)[] = [];
    serveCustomer([
      http.get(NOTES_URL, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        cursors.push(cursor);
        return HttpResponse.json(
          cursor === null
            ? cursorPage([note()], "t1_abc_0193a9f26c1e7b3a9f000000000002")
            : cursorPage([note({ id: NOTE_TWO, body: "Older note" })], null),
        );
      }),
    ]);
    const user = userEvent.setup();
    const section = await notesSection();
    await user.click(await within(section).findByRole("button", { name: "Show more notes" }));
    expect(await within(section).findByText("Older note")).toBeInTheDocument();
    expect(cursors).toEqual([null, "t1_abc_0193a9f26c1e7b3a9f000000000002"]);
  });

  it("asks for an explicit visibility before saving a new note", async () => {
    let posted = false;
    serveCustomer([
      http.post(NOTES_URL, () => {
        posted = true;
        return HttpResponse.json({}, { status: 500 });
      }),
    ]);
    const user = userEvent.setup();
    const section = await notesSection();
    await user.click(within(section).getByRole("button", { name: "Add note" }));
    const form = within(section).getByRole("form", { name: "Add note" });
    expect(within(form).getByRole("radio", { name: /Private/ })).not.toBeChecked();
    expect(within(form).getByRole("radio", { name: /Team/ })).not.toBeChecked();
    await user.type(within(form).getByLabelText("Note"), "Anniversary next month");
    await user.click(within(form).getByRole("button", { name: "Add note" }));
    expect(await within(form).findByText("Choose who can see this note.")).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it("adds a note with the chosen visibility and refreshes the list", async () => {
    const items = [note()];
    let posted: unknown;
    serveCustomer([
      http.get(NOTES_URL, () => HttpResponse.json(cursorPage(items))),
      http.post(NOTES_URL, async ({ request }) => {
        posted = await request.json();
        const created = note({
          id: uid(312),
          body: "Anniversary next month",
          visibility: "PRIVATE",
          allowedActions: ["edit"],
        });
        items.unshift(created);
        return HttpResponse.json(created, { status: 201 });
      }),
    ]);
    const user = userEvent.setup();
    const section = await notesSection();
    await user.click(within(section).getByRole("button", { name: "Add note" }));
    const form = within(section).getByRole("form", { name: "Add note" });
    await user.type(within(form).getByLabelText("Note"), "Anniversary next month");
    await user.click(within(form).getByRole("radio", { name: /Private/ }));
    await user.click(within(form).getByRole("button", { name: "Add note" }));
    expect(await within(section).findByText("Anniversary next month")).toBeInTheDocument();
    expect(posted).toEqual({ body: "Anniversary next month", visibility: "PRIVATE" });
  });

  it("offers Edit only on notes the server marks editable, and sends the version", async () => {
    let patched: unknown;
    const items = [
      note({ id: NOTE_ONE, body: "Mine to change", allowedActions: ["edit"], version: 2 }),
      note({ id: NOTE_TWO, body: "Not mine", allowedActions: [] }),
    ];
    serveCustomer([
      http.get(NOTES_URL, () => HttpResponse.json(cursorPage(items))),
      http.patch(`${API}/notes/${NOTE_ONE}`, async ({ request }) => {
        patched = await request.json();
        const saved = note({ id: NOTE_ONE, body: "Changed", version: 3, allowedActions: ["edit"] });
        items.splice(0, 1, saved);
        return HttpResponse.json(saved);
      }),
    ]);
    const user = userEvent.setup();
    const section = await notesSection();
    const editButtons = await within(section).findAllByRole("button", { name: "Edit note" });
    expect(editButtons).toHaveLength(1);
    await user.click(editButtons[0] as HTMLElement);
    const form = within(section).getByRole("form", { name: "Edit note" });
    const body = within(form).getByLabelText("Note");
    await user.clear(body);
    await user.type(body, "Changed");
    await user.click(within(form).getByRole("button", { name: "Save note" }));
    expect(await within(section).findByText("Changed")).toBeInTheDocument();
    expect(patched).toEqual({ expectedVersion: 2, body: "Changed", visibility: "RECORD" });
  });

  it("explains a refused edit (not the author) and does not overwrite the note", async () => {
    serveCustomer([
      http.get(NOTES_URL, () =>
        HttpResponse.json(cursorPage([note({ allowedActions: ["edit"] })])),
      ),
      http.patch(`${API}/notes/${NOTE_ONE}`, () => problem(404, "NOT_FOUND")),
    ]);
    const user = userEvent.setup();
    const section = await notesSection();
    await user.click(await within(section).findByRole("button", { name: "Edit note" }));
    const form = within(section).getByRole("form", { name: "Edit note" });
    await user.click(within(form).getByRole("button", { name: "Save note" }));
    expect(await within(form).findByText(NOTE_NOT_EDITABLE_MESSAGE)).toBeInTheDocument();
  });

  it("hides add and edit controls without crm.create or edit rights", async () => {
    serveUserWith(["customers.view", "crm.view"]);
    serveCustomer([
      http.get(NOTES_URL, () => HttpResponse.json(cursorPage([note({ allowedActions: [] })]))),
    ]);
    const section = await notesSection();
    expect(await within(section).findByText("Prefers a late check-out.")).toBeInTheDocument();
    expect(within(section).queryByRole("button", { name: "Add note" })).not.toBeInTheDocument();
    expect(within(section).queryByRole("button", { name: "Edit note" })).not.toBeInTheDocument();
  });

  it("has no delete control", async () => {
    serveCustomer([
      http.get(NOTES_URL, () =>
        HttpResponse.json(cursorPage([note({ allowedActions: ["edit"] })])),
      ),
    ]);
    const section = await notesSection();
    expect(await within(section).findByText("Prefers a late check-out.")).toBeInTheDocument();
    expect(
      within(section).queryByRole("button", { name: /delete|remove/i }),
    ).not.toBeInTheDocument();
  });
});
