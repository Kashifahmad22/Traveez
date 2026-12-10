import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { serveCustomer, openCustomer } from "@/features/customers/crm/crm-test-helpers";
import { enquiryDefaultHandlers } from "@/test/msw/enquiry-handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { BOOKING_NUMBER, BOOKING_ONE } from "@/test/booking-fixtures";
import { reminderTask, task, TASK_ONE } from "@/test/task-fixtures";
import { serveTasks, TASKS_URL } from "./task-test-helpers";

registerMswLifecycle();

const PAGE = "/sales/follow-ups";

/** The list row (li) that holds the task with this title. */
async function rowFor(title: string): Promise<HTMLElement> {
  const heading = await screen.findByRole("heading", { level: 3, name: title });
  return heading.closest("li") as HTMLElement;
}

describe("payment reminder rows", () => {
  it("shows the badge, the booking link and 'Created by system'", async () => {
    serveTasks([reminderTask()]);
    renderApp(PAGE);
    const row = await rowFor(reminderTask().title);

    expect(within(row).getByText("Payment reminder")).toBeInTheDocument();
    const link = within(row).getByRole("link", { name: BOOKING_NUMBER });
    expect(link).toHaveAttribute("href", `/trips/bookings/${BOOKING_ONE}`);
    expect(within(row).getByText("Created by system")).toBeInTheDocument();
  });

  it("omits the booking link when the viewer may not see the booking", async () => {
    serveTasks([reminderTask({ booking: undefined })]);
    renderApp(PAGE);
    const row = await rowFor(reminderTask().title);

    expect(within(row).getByText("Payment reminder")).toBeInTheDocument();
    expect(within(row).queryByRole("link", { name: BOOKING_NUMBER })).toBeNull();
    expect(within(row).queryByText(/Booking:/)).toBeNull();
  });

  it("never offers Edit, even if the server lists it", async () => {
    serveTasks([reminderTask({ allowedActions: ["edit", "complete", "cancel", "reassign"] })]);
    renderApp(PAGE);
    const row = await rowFor(reminderTask().title);

    expect(within(row).queryByRole("button", { name: /^Edit:/ })).toBeNull();
    expect(within(row).getByRole("button", { name: /^Mark done:/ })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: /^Cancel task:/ })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: /^Reassign:/ })).toBeInTheDocument();
  });

  it("names the creator on a staff task and no booking link on a follow-up", async () => {
    serveTasks([task({ id: TASK_ONE })]);
    renderApp(PAGE);
    const row = await rowFor(task().title);

    expect(within(row).getByText("Created by Asha Verma")).toBeInTheDocument();
    expect(within(row).queryByText("Created by system")).toBeNull();
    expect(within(row).queryByRole("link", { name: BOOKING_NUMBER })).toBeNull();
    expect(within(row).getByRole("button", { name: /^Edit:/ })).toBeInTheDocument();
  });

  it("shows the reminder on the customer follow-ups panel with its booking link", async () => {
    serveCustomer(enquiryDefaultHandlers());
    server.use(
      http.get(`${TASKS_URL}`, () =>
        HttpResponse.json({ items: [reminderTask()], page: 1, pageSize: 25, total: 1 }),
      ),
    );
    await openCustomer();
    const heading = await screen.findByRole("heading", { level: 3, name: reminderTask().title });
    const row = heading.closest("li") as HTMLElement;
    expect(within(row).getByRole("link", { name: BOOKING_NUMBER })).toBeInTheDocument();
    expect(within(row).getByText("Created by system")).toBeInTheDocument();
  });
});

describe("create dialog task types", () => {
  it("offers only Follow-up and General task, never a payment reminder", async () => {
    serveCustomer(enquiryDefaultHandlers());
    const user = userEvent.setup();
    await openCustomer();
    await user.click(await screen.findByRole("button", { name: "Add follow-up" }));
    const dialog = await screen.findByRole("dialog");
    const select = within(dialog).getByLabelText("Type");
    const options = within(select).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["Follow-up", "General task"]);
    expect(within(select).queryByRole("option", { name: "Payment reminder" })).toBeNull();
  });

  it("sends the chosen creatable type", async () => {
    serveCustomer(enquiryDefaultHandlers());
    const bodies: Record<string, unknown>[] = [];
    server.use(
      http.post(TASKS_URL, async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(task(), { status: 201 });
      }),
    );
    const user = userEvent.setup();
    await openCustomer();
    await user.click(await screen.findByRole("button", { name: "Add follow-up" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Type"), { target: { value: "GENERAL" } });
    await user.type(within(dialog).getByLabelText("Title"), "Check passport copy");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ type: "GENERAL", title: "Check passport copy" });
  });
});
