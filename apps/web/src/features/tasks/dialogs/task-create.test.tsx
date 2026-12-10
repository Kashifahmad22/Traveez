import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  serveCustomer,
  openCustomer,
  serveUserWith,
} from "@/features/customers/crm/crm-test-helpers";
import { CUSTOMER_ONE, ownerCandidate } from "@/test/customer-fixtures";
import { RIYA_ID } from "@/test/admin-fixtures";
import { problem } from "@/test/msw/problems";
import { enquiryDefaultHandlers } from "@/test/msw/enquiry-handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { task, closedTask, TASK_ONE } from "@/test/task-fixtures";
import { TASK_BUSINESS_MESSAGES } from "../messages";
import { candidatePage, serveTasks, TASKS_URL, API } from "../task-test-helpers";

registerMswLifecycle();

/** Records each POST /tasks body and answers 201 with a task. */
function recordCreates() {
  const bodies: Record<string, unknown>[] = [];
  server.use(
    http.post(TASKS_URL, async ({ request }) => {
      bodies.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json(task(), { status: 201 });
    }),
  );
  return bodies;
}

/** Opens the customer page and the Add follow-up dialog from its Follow-ups panel. */
async function openAddFollowUp() {
  const user = userEvent.setup();
  await openCustomer();
  await user.click(await screen.findByRole("button", { name: "Add follow-up" }));
  return { user, dialog: await screen.findByRole("dialog") };
}

describe("create follow-up dialog", () => {
  it("sends the due date and time as the IST instant and links the customer", async () => {
    const bodies = recordCreates();
    serveCustomer(enquiryDefaultHandlers());
    const { user, dialog } = await openAddFollowUp();
    await user.type(within(dialog).getByLabelText("Title"), "Call about dates");
    fireEvent.change(within(dialog).getByLabelText("Due date"), {
      target: { value: "2026-12-11" },
    });
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      type: "FOLLOW_UP",
      title: "Call about dates",
      isPrivate: false,
      dueAt: "2026-12-11T04:30:00.000Z",
      customerId: CUSTOMER_ONE,
    });
  });

  it("uses the typed IST time, not the browser's zone", async () => {
    const bodies = recordCreates();
    serveCustomer(enquiryDefaultHandlers());
    const { user, dialog } = await openAddFollowUp();
    await user.type(within(dialog).getByLabelText("Title"), "Late call");
    fireEvent.change(within(dialog).getByLabelText("Due date"), {
      target: { value: "2026-12-11" },
    });
    fireEvent.change(within(dialog).getByLabelText("Due time"), { target: { value: "23:15" } });
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ dueAt: "2026-12-11T17:45:00.000Z" });
  });

  it("sends no due date when the date is empty", async () => {
    const bodies = recordCreates();
    serveCustomer(enquiryDefaultHandlers());
    const { user, dialog } = await openAddFollowUp();
    await user.type(within(dialog).getByLabelText("Title"), "No date yet");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("dueAt");
  });

  it("sends isPrivate when the Private switch is on", async () => {
    const bodies = recordCreates();
    serveCustomer(enquiryDefaultHandlers());
    const { user, dialog } = await openAddFollowUp();
    await user.type(within(dialog).getByLabelText("Title"), "Private note");
    await user.click(within(dialog).getByRole("switch", { name: "Private" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ isPrivate: true });
  });

  it("asks for a title before sending", async () => {
    const bodies = recordCreates();
    serveCustomer(enquiryDefaultHandlers());
    const { user, dialog } = await openAddFollowUp();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Add a short title.")).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });

  it("shows the assignee picker and sends the chosen assignee with followups.assign", async () => {
    const bodies = recordCreates();
    server.use(
      http.get(`${TASKS_URL}/assignee-candidates`, () =>
        HttpResponse.json(candidatePage([ownerCandidate()])),
      ),
    );
    serveCustomer(enquiryDefaultHandlers());
    const { user, dialog } = await openAddFollowUp();
    await user.type(within(dialog).getByLabelText("Title"), "Hand over");
    await user.click(await within(dialog).findByRole("button", { name: /Riya Sharma/ }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ assigneeId: RIYA_ID });
  });

  it("hides the assignee picker and never loads candidates without followups.assign", async () => {
    let candidateCalls = 0;
    server.use(
      http.get(`${TASKS_URL}/assignee-candidates`, () => {
        candidateCalls += 1;
        return HttpResponse.json(candidatePage([]));
      }),
    );
    serveUserWith(["customers.view", "followups.view", "followups.create"]);
    serveCustomer(enquiryDefaultHandlers());
    const { dialog } = await openAddFollowUp();
    expect(within(dialog).queryByText(/Assign to/)).toBeNull();
    expect(candidateCalls).toBe(0);
  });

  it("maps a server business code to fixed copy and keeps what was typed", async () => {
    server.use(
      http.post(TASKS_URL, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "assignee_cannot_see_record", message: "server text" }],
        }),
      ),
    );
    serveCustomer(enquiryDefaultHandlers());
    const { user, dialog } = await openAddFollowUp();
    await user.type(within(dialog).getByLabelText("Title"), "Keep me");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      TASK_BUSINESS_MESSAGES.assignee_cannot_see_record,
    );
    expect(within(dialog).getByLabelText("Title")).toHaveValue("Keep me");
  });
});

describe("Create follow-up after completing a task", () => {
  it("offers a follow-up prefilled from the finished task and its record", async () => {
    const bodies = recordCreates();
    const user = userEvent.setup();
    serveTasks([task()]);
    server.use(
      http.post(`${API}/tasks/${TASK_ONE}/complete`, () =>
        HttpResponse.json(closedTask("DONE", { outcome: "Confirmed dates" })),
      ),
    );
    serveCustomer(enquiryDefaultHandlers());
    await openCustomer();

    await user.click(
      await screen.findByRole("button", { name: "Mark done: Call Meera about dates" }),
    );
    const complete = await screen.findByRole("dialog");
    await user.type(within(complete).getByLabelText(/Outcome/), "Confirmed dates");
    await user.click(within(complete).getByRole("button", { name: "Mark as done" }));

    expect(await screen.findByText("Marked done: Call Meera about dates.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create follow-up" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Title")).toHaveValue("Call Meera about dates");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      type: "FOLLOW_UP",
      title: "Call Meera about dates",
      customerId: CUSTOMER_ONE,
    });
  });
});
