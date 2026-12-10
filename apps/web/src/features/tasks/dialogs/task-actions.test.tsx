import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse, type HttpHandler } from "msw";
import { describe, expect, it } from "vitest";
import { IDS } from "@/test/fixtures";
import { ownerCandidate } from "@/test/customer-fixtures";
import { RIYA_ID } from "@/test/admin-fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { closedTask, task, TASK_ONE } from "@/test/task-fixtures";
import { candidatePage, serveTasks, TASKS_URL, API } from "../task-test-helpers";
import { TASK_BUSINESS_MESSAGES, TASK_CHANGED_MESSAGE } from "../messages";
import { CANCEL_REASON_MESSAGE } from "./cancel-task-dialog";

registerMswLifecycle();

const PAGE = "/sales/follow-ups";
const TASK_PATH = `${TASKS_URL}/${TASK_ONE}`;

/** Records each body sent to a write endpoint and answers with `respond`. */
function onWrite(method: "post" | "patch", path: string, respond: () => Response) {
  const bodies: Record<string, unknown>[] = [];
  const handler = async ({ request }: { request: Request }) => {
    bodies.push((await request.json()) as Record<string, unknown>);
    return respond();
  };
  const h: HttpHandler = method === "post" ? http.post(path, handler) : http.patch(path, handler);
  server.use(h);
  return bodies;
}

/** Renders My tasks with one open task and returns that task's row. */
async function openRow(items = [task()]) {
  serveTasks(items);
  renderApp(PAGE);
  const heading = await screen.findByRole("heading", { level: 3, name: items[0]?.title ?? "" });
  return heading.closest("li") as HTMLElement;
}

describe("complete", () => {
  it("requires an outcome for a follow-up before anything is sent", async () => {
    const user = userEvent.setup();
    const bodies = onWrite("post", `${TASK_PATH}/complete`, () =>
      HttpResponse.json(closedTask("DONE")),
    );
    await openRow();
    await user.click(
      await screen.findByRole("button", { name: "Mark done: Call Meera about dates" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(/Outcome \(required\)/)).toHaveAttribute(
      "aria-required",
      "true",
    );
    await user.click(within(dialog).getByRole("button", { name: "Mark as done" }));
    expect(
      await within(dialog).findByText(TASK_BUSINESS_MESSAGES.outcome_required),
    ).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });

  it("lets a general task be completed without an outcome", async () => {
    const user = userEvent.setup();
    const general = task({ type: "GENERAL", customerId: null, customer: undefined });
    const bodies = onWrite("post", `${TASK_PATH}/complete`, () =>
      HttpResponse.json(
        closedTask("DONE", { type: "GENERAL", customerId: null, customer: undefined }),
      ),
    );
    await openRow([general]);
    await user.click(
      await screen.findByRole("button", { name: "Mark done: Call Meera about dates" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(/Outcome \(optional\)/)).not.toHaveAttribute(
      "aria-required",
    );
    await user.click(within(dialog).getByRole("button", { name: "Mark as done" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ expectedVersion: 1 });
    expect(screen.queryByRole("button", { name: "Create follow-up" })).toBeNull();
  });

  it("maps the server's outcome_required to fixed copy", async () => {
    const user = userEvent.setup();
    onWrite("post", `${TASK_PATH}/complete`, () =>
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "outcome_required", message: "server text" }],
      }),
    );
    await openRow();
    await user.click(
      await screen.findByRole("button", { name: "Mark done: Call Meera about dates" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Outcome/), "Done");
    await user.click(within(dialog).getByRole("button", { name: "Mark as done" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      TASK_BUSINESS_MESSAGES.outcome_required,
    );
  });

  it("asks for a reload on a 409 and sends nothing else", async () => {
    const user = userEvent.setup();
    onWrite("post", `${TASK_PATH}/complete`, () =>
      problem(409, "VERSION_CONFLICT", { currentRevision: "2" }),
    );
    await openRow();
    await user.click(
      await screen.findByRole("button", { name: "Mark done: Call Meera about dates" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Outcome/), "Done");
    await user.click(within(dialog).getByRole("button", { name: "Mark as done" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(TASK_CHANGED_MESSAGE);
  });
});

describe("cancel", () => {
  it("needs a reason of at least 5 characters", async () => {
    const user = userEvent.setup();
    const bodies = onWrite("post", `${TASK_PATH}/cancel`, () =>
      HttpResponse.json(closedTask("CANCELLED")),
    );
    await openRow();
    await user.click(
      await screen.findByRole("button", { name: "Cancel task: Call Meera about dates" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "no");
    await user.click(within(dialog).getByRole("button", { name: "Cancel task" }));
    expect(await within(dialog).findByText(CANCEL_REASON_MESSAGE)).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });

  it("sends the reason with the expected version", async () => {
    const user = userEvent.setup();
    const bodies = onWrite("post", `${TASK_PATH}/cancel`, () =>
      HttpResponse.json(closedTask("CANCELLED")),
    );
    await openRow();
    await user.click(
      await screen.findByRole("button", { name: "Cancel task: Call Meera about dates" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "Customer booked elsewhere");
    await user.click(within(dialog).getByRole("button", { name: "Cancel task" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ expectedVersion: 1, reason: "Customer booked elsewhere" });
  });

  it("maps the server's task_closed to fixed copy", async () => {
    const user = userEvent.setup();
    onWrite("post", `${TASK_PATH}/cancel`, () =>
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "task_closed", message: "server text" }],
      }),
    );
    await openRow();
    await user.click(
      await screen.findByRole("button", { name: "Cancel task: Call Meera about dates" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "Customer booked elsewhere");
    await user.click(within(dialog).getByRole("button", { name: "Cancel task" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      TASK_BUSINESS_MESSAGES.task_closed,
    );
  });
});

describe("reassign", () => {
  it("sends the chosen assignee and maps assignee_cannot_see_record", async () => {
    const user = userEvent.setup();
    server.use(
      http.get(`${API}/tasks/assignee-candidates`, () =>
        HttpResponse.json(candidatePage([ownerCandidate()])),
      ),
    );
    const bodies = onWrite("post", `${TASK_PATH}/assignee`, () =>
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "assignee_cannot_see_record", message: "server text" }],
      }),
    );
    await openRow();
    await user.click(
      await screen.findByRole("button", { name: "Reassign: Call Meera about dates" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: /Riya Sharma/ }));
    await user.click(within(dialog).getByRole("button", { name: "Reassign" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      TASK_BUSINESS_MESSAGES.assignee_cannot_see_record,
    );
    expect(bodies[0]).toEqual({ expectedVersion: 1, assigneeId: RIYA_ID });
  });

  it("refuses the current assignee without sending anything", async () => {
    const user = userEvent.setup();
    server.use(
      http.get(`${API}/tasks/assignee-candidates`, () =>
        HttpResponse.json(
          candidatePage([ownerCandidate({ employeeId: IDS.employee, name: "Asha Verma" })]),
        ),
      ),
    );
    const bodies = onWrite("post", `${TASK_PATH}/assignee`, () => HttpResponse.json(task()));
    await openRow();
    await user.click(
      await screen.findByRole("button", { name: "Reassign: Call Meera about dates" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: /Asha Verma/ }));
    await user.click(within(dialog).getByRole("button", { name: "Reassign" }));
    expect(
      await within(dialog).findByText(TASK_BUSINESS_MESSAGES.assignee_unchanged),
    ).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });
});

describe("edit", () => {
  it("says nothing changed and sends nothing when no field changed", async () => {
    const user = userEvent.setup();
    const bodies = onWrite("patch", TASK_PATH, () => HttpResponse.json(task()));
    await openRow();
    await user.click(await screen.findByRole("button", { name: "Edit: Call Meera about dates" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await within(dialog).findByText("Nothing has changed.")).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });

  it("sends only the changed title with the expected version", async () => {
    const user = userEvent.setup();
    const bodies = onWrite("patch", TASK_PATH, () =>
      HttpResponse.json(task({ title: "Call Meera on Friday", version: 2 })),
    );
    await openRow();
    await user.click(await screen.findByRole("button", { name: "Edit: Call Meera about dates" }));
    const dialog = await screen.findByRole("dialog");
    const title = within(dialog).getByLabelText("Title");
    await user.clear(title);
    await user.type(title, "Call Meera on Friday");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ expectedVersion: 1, title: "Call Meera on Friday" });
  });

  it("sends a null due date when the date is cleared", async () => {
    const user = userEvent.setup();
    const bodies = onWrite("patch", TASK_PATH, () =>
      HttpResponse.json(task({ dueAt: null, version: 2 })),
    );
    await openRow();
    await user.click(await screen.findByRole("button", { name: "Edit: Call Meera about dates" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Due date"), { target: { value: "" } });
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ expectedVersion: 1, dueAt: null });
  });

  it("shows the not-found copy when the task is no longer visible", async () => {
    const user = userEvent.setup();
    server.use(http.patch(TASK_PATH, () => problem(404, "NOT_FOUND")));
    await openRow();
    await user.click(await screen.findByRole("button", { name: "Edit: Call Meera about dates" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Title"), " again");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Not found or no access.");
  });
});
