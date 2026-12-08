import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { customerPage, ownerCandidate } from "@/test/customer-fixtures";
import { cursorPage, note, NOTE_ONE } from "@/test/crm-fixtures";
import {
  enquiryCreated,
  enquiryDetail,
  enquiryOwnerChanged,
  enquiryStatusChanged,
  enquiryUpdated,
} from "@/test/enquiry-fixtures";
import { RIYA_ID } from "@/test/admin-fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import {
  NOTES_URL,
  OWNER_URL,
  TIMELINE_URL,
  TRANSFER_CANDIDATES_URL,
  openEnquiry,
  serveEnquiry,
  serveUserWith,
} from "../enquiry-test-helpers";
import { INVALID_NEW_OWNER_MESSAGE } from "./reassign-enquiry-dialog";

registerMswLifecycle();

async function openReassign(user: ReturnType<typeof userEvent.setup>) {
  await openEnquiry();
  await user.click(screen.getByRole("button", { name: "Reassign" }));
  return screen.findByRole("dialog", { name: "Reassign enquiry" });
}

describe("enquiry reassignment", () => {
  it("offers candidates from the server for this enquiry and sends the chosen owner with the version", async () => {
    serveEnquiry([], { version: 6, allowedActions: ["transfer_owner"] });
    server.use(
      http.get(TRANSFER_CANDIDATES_URL, () =>
        HttpResponse.json(
          customerPage([ownerCandidate({ employeeId: RIYA_ID, name: "Riya Sharma" })]),
        ),
      ),
    );
    let body: Record<string, unknown> | undefined;
    server.use(
      http.post(OWNER_URL, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          enquiryDetail({ version: 7, owner: { employeeId: RIYA_ID, name: "Riya Sharma" } }),
        );
      }),
    );
    const user = userEvent.setup();
    const dialog = await openReassign(user);
    await user.click(await within(dialog).findByRole("button", { name: /Riya Sharma/ }));
    await user.type(within(dialog).getByLabelText("Reason"), "Client moved to the Sales team");
    await user.click(within(dialog).getByRole("button", { name: "Reassign" }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toEqual({
      employeeId: RIYA_ID,
      reason: "Client moved to the Sales team",
      expectedVersion: 6,
    });
    expect(await screen.findByText("Owner changed to Riya Sharma.")).toBeInTheDocument();
  });

  it("describes the candidate list in terms of the enquiry, not a customer", async () => {
    serveEnquiry([], { allowedActions: ["transfer_owner"] });
    server.use(http.get(TRANSFER_CANDIDATES_URL, () => HttpResponse.json(customerPage([]))));
    const dialog = await openReassign(userEvent.setup());
    expect(
      within(dialog).getByText("Only employees you can hand this enquiry to are listed."),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/hand a customer to/)).not.toBeInTheDocument();
  });

  it("asks for a choice of owner before anything is sent", async () => {
    serveEnquiry([], { allowedActions: ["transfer_owner"] });
    let posted = false;
    server.use(
      http.post(OWNER_URL, () => {
        posted = true;
        return HttpResponse.json(enquiryDetail());
      }),
    );
    const user = userEvent.setup();
    const dialog = await openReassign(user);
    await user.click(within(dialog).getByRole("button", { name: "Reassign" }));
    expect(await within(dialog).findByText("Choose the new owner.")).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it("clears the choice and says so when the server reports invalid_owner", async () => {
    serveEnquiry([], { allowedActions: ["transfer_owner"] });
    server.use(
      http.post(OWNER_URL, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "employeeId", code: "invalid_owner", message: "server text" }],
        }),
      ),
    );
    const user = userEvent.setup();
    const dialog = await openReassign(user);
    await user.click(await within(dialog).findByRole("button", { name: /Riya Sharma/ }));
    await user.type(within(dialog).getByLabelText("Reason"), "Client moved to the Sales team");
    await user.click(within(dialog).getByRole("button", { name: "Reassign" }));
    expect(await within(dialog).findByText(INVALID_NEW_OWNER_MESSAGE)).toBeInTheDocument();
  });

  it("is offered only when the server allows a transfer", async () => {
    serveEnquiry([], { allowedActions: ["edit"] });
    await openEnquiry();
    expect(screen.queryByRole("button", { name: "Reassign" })).toBeNull();
  });

  it("is hidden from a user without enquiries.assign, whose allowedActions lack a transfer", async () => {
    serveUserWith(["enquiries.view", "enquiries.edit"]);
    serveEnquiry([], { allowedActions: ["edit"] });
    await openEnquiry();
    expect(screen.queryByRole("button", { name: "Reassign" })).toBeNull();
  });
});

describe("enquiry activity", () => {
  it("shows the enquiry's own events in words", async () => {
    serveEnquiry();
    server.use(
      http.get(TIMELINE_URL, () =>
        HttpResponse.json(
          cursorPage(
            [
              enquiryStatusChanged(),
              enquiryOwnerChanged(),
              enquiryUpdated(["budgetPaise", "travelStart"]),
              enquiryCreated(),
            ],
            null,
          ),
        ),
      ),
    );
    await openEnquiry();
    const activity = screen.getByRole("region", { name: "Activity" });
    expect(
      await within(activity).findByText("Changed the enquiry status from New to Lost (Price)"),
    ).toBeInTheDocument();
    expect(
      within(activity).getByText("Changed the enquiry owner from Asha Verma to Ravi Kumar"),
    ).toBeInTheDocument();
    expect(
      within(activity).getByText("Updated the enquiry: budget and travel dates"),
    ).toBeInTheDocument();
    expect(within(activity).getByText("Created an enquiry (New)")).toBeInTheDocument();
  });

  it("says so when there is no activity yet", async () => {
    serveEnquiry();
    await openEnquiry();
    const activity = screen.getByRole("region", { name: "Activity" });
    expect(await within(activity).findByText("No activity yet.")).toBeInTheDocument();
  });

  it("shows an error with Retry when the activity cannot load", async () => {
    serveEnquiry();
    let calls = 0;
    server.use(
      http.get(TIMELINE_URL, () => {
        calls += 1;
        if (calls <= 3) return problem(500, "INTERNAL_ERROR");
        return HttpResponse.json(cursorPage([enquiryCreated()], null));
      }),
    );
    const user = userEvent.setup();
    await openEnquiry();
    const activity = screen.getByRole("region", { name: "Activity" });
    await user.click(
      await within(activity).findByRole("button", { name: "Retry" }, { timeout: 8000 }),
    );
    expect(
      await within(activity).findByText("Created an enquiry (New)", {}, { timeout: 8000 }),
    ).toBeInTheDocument();
  });
});

describe("enquiry notes (CRM-3 section on the enquiry endpoints)", () => {
  it("lists the notes the enquiry endpoint returns", async () => {
    serveEnquiry([
      http.get(NOTES_URL, () =>
        HttpResponse.json(cursorPage([note({ id: NOTE_ONE, body: "Wants a villa." })])),
      ),
    ]);
    await openEnquiry();
    const notes = await screen.findByRole("region", { name: "Notes" });
    expect(await within(notes).findByText("Wants a villa.")).toBeInTheDocument();
  });

  it("adds a note through POST /enquiries/:id/notes", async () => {
    serveEnquiry();
    let body: Record<string, unknown> | undefined;
    server.use(
      http.post(NOTES_URL, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(note({ body: "Call after lunch." }), { status: 201 });
      }),
    );
    const user = userEvent.setup();
    await openEnquiry();
    const notes = await screen.findByRole("region", { name: "Notes" });
    await user.click(within(notes).getByRole("button", { name: "Add note" }));
    await user.type(within(notes).getByLabelText("Note"), "Call after lunch.");
    await user.click(within(notes).getByRole("radio", { name: /Team/ }));
    await user.click(within(notes).getByRole("button", { name: "Add note" }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toEqual({ body: "Call after lunch.", visibility: "RECORD" });
  });

  it("is hidden from users without crm.view", async () => {
    serveUserWith(["enquiries.view", "enquiries.edit"]);
    serveEnquiry();
    await openEnquiry();
    expect(screen.queryByRole("region", { name: "Notes" })).toBeNull();
  });
});
