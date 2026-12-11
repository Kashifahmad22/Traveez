import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse, type HttpHandler } from "msw";
import { describe, expect, it, vi } from "vitest";
import { ownerCandidate } from "@/test/customer-fixtures";
import { DEV_ID, RIYA_ID } from "@/test/admin-fixtures";
import { handoverPreview, handoverResult } from "@/test/crm-management-fixtures";
import { makeGrantedUser } from "@/test/fixtures";
import { adminDefaultHandlers, API } from "@/test/msw/admin-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import {
  ASSIGNEE_CANNOT_SEE_MESSAGE,
  HANDOVER_FORBIDDEN_MESSAGE,
  HANDOVER_TARGET_INVALID_MESSAGE,
} from "./handover-model";

registerMswLifecycle();

/** Riya is the employee being handed over (the admin defaults know her); Dev is the one who takes the work. */
const EMPLOYEE_ID = RIYA_ID;
const EMPLOYEE_PATH = `/team/employees/${EMPLOYEE_ID}`;
const HANDOVER_URL = `${API}/employees/${EMPLOYEE_ID}/crm-handover`;
const REASON = "Leaving the company, client work to be handed over.";

function candidatesPage() {
  return {
    items: [ownerCandidate({ employeeId: DEV_ID, name: "Dev Mehta" })],
    page: 1,
    pageSize: 25,
    total: 1,
  };
}

/** The employee page (profile tab) with the preview, the three candidate lists and the given POST. */
function serveHandover(
  options: { preview?: ReturnType<typeof handoverPreview>; post?: HttpHandler } = {},
) {
  server.use(
    ...adminDefaultHandlers(),
    http.get(HANDOVER_URL, () =>
      HttpResponse.json(options.preview ?? handoverPreview({ employeeId: EMPLOYEE_ID })),
    ),
    http.get(`${API}/customers/owner-candidates`, () => HttpResponse.json(candidatesPage())),
    http.get(`${API}/enquiries/owner-candidates`, () => HttpResponse.json(candidatesPage())),
    http.get(`${API}/tasks/assignee-candidates`, () => HttpResponse.json(candidatesPage())),
    ...(options.post ? [options.post] : []),
  );
}

async function openWizard() {
  const user = userEvent.setup();
  const rendered = renderApp(EMPLOYEE_PATH);
  await user.click(await screen.findByRole("button", { name: "Hand over CRM work" }));
  const dialog = await screen.findByRole("dialog", { name: "Hand over CRM work" });
  return { user, dialog, queryClient: rendered.queryClient };
}

/** Picks Riya for each type shown, in the order the pickers appear. */
async function pickTargets(user: ReturnType<typeof userEvent.setup>, count: number) {
  for (let i = 0; i < count; i += 1) {
    const [first] = await screen.findAllByRole("button", { name: /Dev Mehta/ });
    if (!first) throw new Error("no candidate to pick");
    await user.click(first);
  }
}

describe("CRM handover: where it is offered", () => {
  it("is offered on the employee profile to holders of employees.edit", async () => {
    serveHandover();
    renderApp(EMPLOYEE_PATH);
    expect(await screen.findByRole("button", { name: "Hand over CRM work" })).toBeInTheDocument();
  });

  it("is hidden without employees.edit", async () => {
    serveHandover();
    server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(["employees.view"]))));
    renderApp(EMPLOYEE_PATH);
    expect(await screen.findByRole("link", { name: /Back to employees/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Hand over CRM work" })).toBeNull();
  });
});

describe("CRM handover: the preview", () => {
  it("shows only the types the preview contains, with the server's counts", async () => {
    serveHandover({ preview: handoverPreview({ enquiries: undefined, tasks: undefined }) });
    const { dialog } = await openWizard();
    expect(await within(dialog).findByLabelText(/Hand over 3 customers/)).toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/enquiries/)).toBeNull();
    expect(within(dialog).queryByLabelText(/open follow-ups/)).toBeNull();
  });

  it("shows open follow-ups with their count when the preview has them", async () => {
    serveHandover();
    const { dialog } = await openWizard();
    expect(await within(dialog).findByLabelText(/Hand over 5 open follow-ups/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Hand over 2 enquiries/)).toBeInTheDocument();
  });

  it("says when a type has nothing to hand over and offers no target for it", async () => {
    serveHandover({
      preview: handoverPreview({
        customers: { count: 0 },
        enquiries: { count: 2 },
        tasks: { count: 0 },
      }),
    });
    const { dialog } = await openWizard();
    expect(await within(dialog).findByText("Customers: none")).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Hand over 2 enquiries/)).toBeEnabled();
  });

  it("explains when the caller may move none of this employee's CRM work", async () => {
    serveHandover({
      preview: handoverPreview({ customers: undefined, enquiries: undefined, tasks: undefined }),
    });
    const { dialog } = await openWizard();
    expect(
      await within(dialog).findByText("No CRM work can be handed over with your permissions."),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Hand over" })).toBeDisabled();
  });
});

describe("CRM handover: submitting", () => {
  it("sends one target per chosen type with the reason, and reports the counts the server returned", async () => {
    let body: unknown;
    serveHandover({
      post: http.post(HANDOVER_URL, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(handoverResult());
      }),
    });
    const { user, dialog, queryClient } = await openWizard();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await within(dialog).findByLabelText(/Hand over 3 customers/);
    await pickTargets(user, 3);
    await user.type(within(dialog).getByLabelText("Reason"), REASON);
    await user.click(within(dialog).getByRole("button", { name: "Hand over" }));

    expect(
      await screen.findByText("Handed over: 3 customers, 2 enquiries, 5 open follow-ups."),
    ).toBeInTheDocument();
    expect(body).toEqual({
      customers: { toEmployeeId: DEV_ID },
      enquiries: { toEmployeeId: DEV_ID },
      tasks: { toEmployeeId: DEV_ID },
      reason: REASON,
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    const keys = invalidate.mock.calls.map(([arg]) => JSON.stringify(arg?.queryKey));
    expect(keys).toEqual(
      expect.arrayContaining([
        JSON.stringify(["customers"]),
        JSON.stringify(["enquiries"]),
        JSON.stringify(["tasks"]),
        JSON.stringify(["dashboard", "summary"]),
        JSON.stringify(["admin", "crm-handover", EMPLOYEE_ID]),
      ]),
    );
  });

  it("asks for a target on each chosen type and sends nothing", async () => {
    let posted = false;
    serveHandover({
      post: http.post(HANDOVER_URL, () => {
        posted = true;
        return HttpResponse.json(handoverResult());
      }),
    });
    const { user, dialog } = await openWizard();
    await within(dialog).findByLabelText(/Hand over 3 customers/);
    await user.type(within(dialog).getByLabelText("Reason"), REASON);
    await user.click(within(dialog).getByRole("button", { name: "Hand over" }));
    expect(
      await within(dialog).findByText("Choose who takes over these customers."),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Choose who takes over these enquiries.")).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it("checks the reason length before sending", async () => {
    let posted = false;
    serveHandover({
      post: http.post(HANDOVER_URL, () => {
        posted = true;
        return HttpResponse.json(handoverResult());
      }),
    });
    const { user, dialog } = await openWizard();
    await within(dialog).findByLabelText(/Hand over 3 customers/);
    await pickTargets(user, 3);
    await user.type(within(dialog).getByLabelText("Reason"), "abcd");
    await user.click(within(dialog).getByRole("button", { name: "Hand over" }));
    expect(
      await within(dialog).findByText("Give a reason of 5 to 500 characters."),
    ).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it("puts handover_target_invalid on the type it names", async () => {
    serveHandover({
      post: http.post(HANDOVER_URL, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [
            { path: "enquiries", code: "handover_target_invalid", message: "server text" },
          ],
        }),
      ),
    });
    const { user, dialog } = await openWizard();
    await within(dialog).findByLabelText(/Hand over 2 enquiries/);
    await pickTargets(user, 3);
    await user.type(within(dialog).getByLabelText("Reason"), REASON);
    await user.click(within(dialog).getByRole("button", { name: "Hand over" }));
    expect(await within(dialog).findByText(HANDOVER_TARGET_INVALID_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText(/Handed over:/)).toBeNull();
  });

  it("explains that nothing moved when the assignee cannot see a linked record", async () => {
    serveHandover({
      post: http.post(HANDOVER_URL, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "assignee_cannot_see_record", message: "server text" }],
        }),
      ),
    });
    const { user, dialog } = await openWizard();
    await within(dialog).findByLabelText(/Hand over 3 customers/);
    await pickTargets(user, 3);
    await user.type(within(dialog).getByLabelText("Reason"), REASON);
    await user.click(within(dialog).getByRole("button", { name: "Hand over" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(ASSIGNEE_CANNOT_SEE_MESSAGE);
    expect(ASSIGNEE_CANNOT_SEE_MESSAGE).toMatch(/nothing was moved/);
  });

  it("maps a 403 to a clear message without the server's text", async () => {
    serveHandover({ post: http.post(HANDOVER_URL, () => problem(403, "FORBIDDEN")) });
    const { user, dialog } = await openWizard();
    await within(dialog).findByLabelText(/Hand over 3 customers/);
    await pickTargets(user, 3);
    await user.type(within(dialog).getByLabelText("Reason"), REASON);
    await user.click(within(dialog).getByRole("button", { name: "Hand over" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(HANDOVER_FORBIDDEN_MESSAGE);
  });
});
