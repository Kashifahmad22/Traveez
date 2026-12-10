import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { at } from "@/test/at";
import { bookingSchedule, unscheduledBooking } from "@/test/schedule-fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { openScheduleBooking, SCHEDULE_URL } from "../schedule-test-helpers";
import { MAX_INSTALMENTS } from "@ghar/contracts";

registerMswLifecycle();

const REVISE_MESSAGE_RULE = "Enter a reason for the revision.";

async function openRevise() {
  const user = userEvent.setup();
  await screen.findByRole("button", { name: "Revise schedule" });
  await user.click(screen.getByRole("button", { name: "Revise schedule" }));
  return { user, dialog: screen.getByRole("dialog") };
}

async function openSet() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Set schedule" }));
  return { user, dialog: screen.getByRole("dialog") };
}

/** Records the PUT body and answers with `response` (default: the same schedule). */
function servePut(
  response: () => Response | Promise<Response> = () => HttpResponse.json(bookingSchedule()),
) {
  const bodies: unknown[] = [];
  server.use(
    http.put(SCHEDULE_URL, async ({ request }) => {
      bodies.push(await request.json());
      return response();
    }),
  );
  return bodies;
}

const labelInputs = (dialog: HTMLElement) =>
  within(dialog).getAllByLabelText("Label") as HTMLInputElement[];
const dateInputs = (dialog: HTMLElement) =>
  Array.from(dialog.querySelectorAll<HTMLInputElement>('input[type="date"]'));
const amountInputs = (dialog: HTMLElement) =>
  within(dialog).getAllByLabelText("Amount (₹)") as HTMLInputElement[];

describe("edit schedule dialog: validation", () => {
  it("requires a reason when revising, and sends nothing", async () => {
    const bodies = servePut();
    await openScheduleBooking(bookingSchedule({ canEdit: true }));
    const { user, dialog } = await openRevise();
    await user.click(within(dialog).getByRole("button", { name: "Save schedule" }));
    expect(await within(dialog).findByText(REVISE_MESSAGE_RULE)).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });

  it("requires a reason of at least 5 characters", async () => {
    servePut();
    await openScheduleBooking(bookingSchedule({ canEdit: true }));
    const { user, dialog } = await openRevise();
    await user.type(within(dialog).getByLabelText("Reason for the revision"), "abc");
    await user.click(within(dialog).getByRole("button", { name: "Save schedule" }));
    expect(
      await within(dialog).findByText("Keep the reason to at least 5 characters."),
    ).toBeInTheDocument();
  });

  it("refuses rows out of due date order and sends nothing", async () => {
    const bodies = servePut();
    await openScheduleBooking(bookingSchedule({ canEdit: true }));
    const { user, dialog } = await openRevise();
    fireEvent.change(at(dateInputs(dialog), 1), { target: { value: "2026-12-01" } });
    await user.type(within(dialog).getByLabelText("Reason for the revision"), "Moved the balance");
    await user.click(within(dialog).getByRole("button", { name: "Save schedule" }));
    expect(
      await within(dialog).findByText(
        "Instalments must be in due date order. Move this row or change its date.",
      ),
    ).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });

  it("allows the same day for two instalments", async () => {
    const bodies = servePut();
    await openScheduleBooking(bookingSchedule({ canEdit: true }));
    const { user, dialog } = await openRevise();
    fireEvent.change(at(dateInputs(dialog), 1), { target: { value: "2026-12-05" } });
    await user.type(within(dialog).getByLabelText("Reason for the revision"), "Same day balance");
    await user.click(within(dialog).getByRole("button", { name: "Save schedule" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
  });

  it("stops at 24 instalments: Add is disabled and the limit is said", async () => {
    await openScheduleBooking(unscheduledBooking({ canEdit: true }));
    const { user, dialog } = await openSet();
    const add = within(dialog).getByRole("button", { name: "Add instalment" });
    for (let i = 1; i < MAX_INSTALMENTS; i += 1) await user.click(add);
    expect(within(dialog).getAllByLabelText("Label")).toHaveLength(MAX_INSTALMENTS);
    expect(within(dialog).getByRole("button", { name: "Add instalment" })).toBeDisabled();
    expect(
      within(dialog).getByText(`A schedule can have at most ${MAX_INSTALMENTS} instalments.`),
    ).toBeInTheDocument();
  });

  it("refuses a zero amount and a bad date on a first schedule, without a reason field", async () => {
    const bodies = servePut();
    await openScheduleBooking(unscheduledBooking({ canEdit: true }));
    const { user, dialog } = await openSet();
    expect(within(dialog).queryByLabelText("Reason for the revision")).not.toBeInTheDocument();
    await user.type(at(labelInputs(dialog), 0), "Only");
    await user.type(at(amountInputs(dialog), 0), "0");
    await user.click(within(dialog).getByRole("button", { name: "Save schedule" }));
    expect(
      await within(dialog).findByText("The amount must be more than zero."),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Enter a valid due date.")).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });
});

describe("edit schedule dialog: rows and guidance", () => {
  it("moves a row up and removes a row", async () => {
    await openScheduleBooking(bookingSchedule({ canEdit: true }));
    const { user, dialog } = await openRevise();
    expect(labelInputs(dialog).map((i) => i.value)).toEqual(["Advance", "Second", "Final"]);
    await user.click(within(dialog).getByRole("button", { name: "Move instalment 2 up" }));
    expect(labelInputs(dialog).map((i) => i.value)).toEqual(["Second", "Advance", "Final"]);
    await user.click(within(dialog).getByRole("button", { name: "Remove instalment 3" }));
    expect(labelInputs(dialog).map((i) => i.value)).toEqual(["Second", "Advance"]);
  });

  it("shows the running difference against the booking total as guidance", async () => {
    await openScheduleBooking(bookingSchedule({ canEdit: true }));
    const { dialog } = await openRevise();
    const guidance = within(dialog).getByRole("status");
    expect(guidance).toHaveTextContent("The instalments match the booking total of ₹12,000.00.");
    fireEvent.change(at(amountInputs(dialog), 2), { target: { value: "2000" } });
    await waitFor(() =>
      expect(guidance).toHaveTextContent("₹1,000.00 still to allocate, out of ₹12,000.00."),
    );
    fireEvent.change(at(amountInputs(dialog), 2), { target: { value: "4000" } });
    await waitFor(() =>
      expect(guidance).toHaveTextContent("₹1,000.00 more than the booking total of ₹12,000.00."),
    );
  });
});

describe("edit schedule dialog: submit and server refusals", () => {
  it("sends expectedRevision and the reason, then closes on success", async () => {
    const bodies = servePut();
    await openScheduleBooking(bookingSchedule({ canEdit: true }));
    const { user, dialog } = await openRevise();
    await user.clear(at(labelInputs(dialog), 0));
    await user.type(at(labelInputs(dialog), 0), "Advance paid");
    await user.type(
      within(dialog).getByLabelText("Reason for the revision"),
      "Customer agreed new dates",
    );
    await user.click(within(dialog).getByRole("button", { name: "Save schedule" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(bodies).toEqual([
      {
        expectedRevision: 2,
        reason: "Customer agreed new dates",
        instalments: [
          { label: "Advance paid", dueDate: "2026-12-05", amountPaise: "400000" },
          { label: "Second", dueDate: "2026-12-08", amountPaise: "500000" },
          { label: "Final", dueDate: "2026-12-25", amountPaise: "300000" },
        ],
      },
    ]);
  });

  it("sends expectedRevision 0 and no reason for a first schedule", async () => {
    const bodies = servePut();
    await openScheduleBooking(unscheduledBooking({ canEdit: true }));
    const { user, dialog } = await openSet();
    await user.type(at(labelInputs(dialog), 0), "Full payment");
    fireEvent.change(at(dateInputs(dialog), 0), { target: { value: "2026-12-20" } });
    await user.type(at(amountInputs(dialog), 0), "12,000.00");
    await user.click(within(dialog).getByRole("button", { name: "Save schedule" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      expectedRevision: 0,
      instalments: [{ label: "Full payment", dueDate: "2026-12-20", amountPaise: "1200000" }],
    });
  });

  it("shows the total mismatch in plain words with the booking total, never the server text", async () => {
    servePut(() =>
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "schedule_total_mismatch", message: "server text" }],
      }),
    );
    await openScheduleBooking(bookingSchedule({ canEdit: true }));
    const { user, dialog } = await openRevise();
    await user.type(within(dialog).getByLabelText("Reason for the revision"), "Changed a row");
    await user.click(within(dialog).getByRole("button", { name: "Save schedule" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The instalments must add up to the booking total of ₹12,000.00. Check the amounts.",
    );
    expect(within(dialog).queryByText("server text")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows the unchanged refusal in plain words", async () => {
    servePut(() =>
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "schedule_unchanged", message: "server text" }],
      }),
    );
    await openScheduleBooking(bookingSchedule({ canEdit: true }));
    const { user, dialog } = await openRevise();
    await user.type(within(dialog).getByLabelText("Reason for the revision"), "Nothing new");
    await user.click(within(dialog).getByRole("button", { name: "Save schedule" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Nothing has changed from the current schedule. Change an instalment, or close this dialog.",
    );
  });

  it("shows the cancelled refusal in plain words", async () => {
    servePut(() =>
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "booking_cancelled", message: "server text" }],
      }),
    );
    await openScheduleBooking(bookingSchedule({ canEdit: true }));
    const { user, dialog } = await openRevise();
    await user.type(within(dialog).getByLabelText("Reason for the revision"), "Cancelled later");
    await user.click(within(dialog).getByRole("button", { name: "Save schedule" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This booking is cancelled, so its schedule cannot be changed.",
    );
  });

  it("on 409 asks the user to reload, and Reload re-reads the schedule without losing the rows", async () => {
    servePut(() => problem(409, "VERSION_CONFLICT"));
    let reads = 0;
    await openScheduleBooking(bookingSchedule({ canEdit: true }), [
      http.get(SCHEDULE_URL, () => {
        reads += 1;
        return HttpResponse.json(bookingSchedule({ canEdit: true }));
      }),
    ]);
    const readsBefore = reads;
    const { user, dialog } = await openRevise();
    await user.type(
      within(dialog).getByLabelText("Reason for the revision"),
      "Someone else edited",
    );
    await user.click(within(dialog).getByRole("button", { name: "Save schedule" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(
      "This schedule was changed by someone else while you were editing.",
    );
    await user.click(within(alert).getByRole("button", { name: "Reload schedule" }));
    await waitFor(() => expect(reads).toBeGreaterThan(readsBefore));
    expect(labelInputs(dialog).map((i) => i.value)).toEqual(["Advance", "Second", "Final"]);
  });

  it("shows the forbidden message for a 403 on write", async () => {
    servePut(() => problem(403, "FORBIDDEN", { requiredPermission: "finance.edit" }));
    await openScheduleBooking(bookingSchedule({ canEdit: true }));
    const { user, dialog } = await openRevise();
    await user.type(within(dialog).getByLabelText("Reason for the revision"), "No rights");
    await user.click(within(dialog).getByRole("button", { name: "Save schedule" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "You do not have permission to change this schedule.",
    );
  });
});
