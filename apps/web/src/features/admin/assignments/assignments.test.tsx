import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { DEV_ID, RIYA_ID, riyaAssignments } from "@/test/admin-fixtures";
import { makeGrantedUser, makeUser } from "@/test/fixtures";
import { adminDefaultHandlers, API } from "@/test/msw/admin-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { ASSIGNMENTS_EXPLAINER } from "./assignment-model";

registerMswLifecycle();

const ASSIGNMENTS_URL = `${API}/employees/${RIYA_ID}/assignments`;
const CUSTOMER_END = /^End Customer/;

/** Opens Riya's Assignments tab directly. */
function openAssignments() {
  return renderApp(`/team/employees/${RIYA_ID}?tab=assignments`);
}

/** Waits until the list has loaded (Riya's customer row is the first active row). */
async function waitForRows() {
  expect(await screen.findByText("Handles the account")).toBeInTheDocument();
}

describe("assignments tab", () => {
  it("lists active assignments, shows the explainer and hides ended rows by default", async () => {
    server.use(...adminDefaultHandlers());
    openAssignments();
    await waitForRows();

    expect(screen.getByText(ASSIGNMENTS_EXPLAINER)).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Assignments" });
    expect(within(table).getByText("Hotel")).toBeInTheDocument();
    expect(screen.queryByText("Enquiry closed")).not.toBeInTheDocument();
  });

  it("sends resourceType and includeEnded=true when the filters change", async () => {
    server.use(...adminDefaultHandlers());
    const urls: string[] = [];
    server.use(
      http.get(ASSIGNMENTS_URL, ({ request }) => {
        urls.push(request.url);
        return HttpResponse.json(riyaAssignments());
      }),
    );
    const user = userEvent.setup();
    openAssignments();
    await waitForRows();

    await user.selectOptions(screen.getByLabelText("Record type"), "HOTEL");
    await waitFor(() => expect(urls.some((url) => url.includes("resourceType=HOTEL"))).toBe(true));
    expect(urls.at(-1)).toContain("includeEnded=false");

    await user.click(screen.getByLabelText("Include ended"));
    await waitFor(() => expect(urls.at(-1)).toContain("includeEnded=true"));
    expect(urls.at(-1)).toContain("resourceType=HOTEL");
  });

  it("shows ended rows when Include ended is on", async () => {
    server.use(...adminDefaultHandlers());
    const user = userEvent.setup();
    openAssignments();
    await waitForRows();

    await user.click(screen.getByLabelText("Include ended"));
    expect(await screen.findByText("Enquiry closed")).toBeInTheDocument();
  });

  it("ends an assignment only after a reason is given, then refetches the list", async () => {
    server.use(...adminDefaultHandlers());
    let body: unknown;
    let listCalls = 0;
    server.use(
      http.get(ASSIGNMENTS_URL, () => {
        listCalls += 1;
        return HttpResponse.json(riyaAssignments());
      }),
      http.post(`${API}/assignments/:assignmentId/end`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(riyaAssignments()[0]);
      }),
    );
    const user = userEvent.setup();
    openAssignments();
    await waitForRows();
    const initialCalls = listCalls;

    await user.click(screen.getByRole("button", { name: CUSTOMER_END }));
    const dialog = await screen.findByRole("dialog", { name: "End assignment" });
    await user.click(within(dialog).getByRole("button", { name: "End assignment" }));
    await waitFor(() =>
      expect(within(dialog).getByLabelText("Reason")).toHaveAttribute("aria-invalid", "true"),
    );
    expect(body).toBeUndefined();

    await user.type(within(dialog).getByLabelText("Reason"), "Customer moved to another agent");
    await user.click(within(dialog).getByRole("button", { name: "End assignment" }));
    expect(await screen.findByText("Assignment ended.")).toBeInTheDocument();
    expect(body).toEqual({ reason: "Customer moved to another agent" });
    await waitFor(() => expect(listCalls).toBeGreaterThan(initialCalls));
  });

  it("shows the 403 requiredPermission from an end request", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.post(`${API}/assignments/:assignmentId/end`, () =>
        problem(403, "FORBIDDEN", { requiredPermission: "customers.assign" }),
      ),
    );
    const user = userEvent.setup();
    openAssignments();
    await waitForRows();

    await user.click(screen.getByRole("button", { name: CUSTOMER_END }));
    const dialog = await screen.findByRole("dialog", { name: "End assignment" });
    await user.type(within(dialog).getByLabelText("Reason"), "Handover to the new owner");
    await user.click(within(dialog).getByRole("button", { name: "End assignment" }));
    expect(
      await within(dialog).findByText("You need customers.assign to manage these assignments."),
    ).toBeInTheDocument();
  });

  it("explains assignee_lacks_module in the transfer dialog", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.post(`${API}/assignments/:assignmentId/transfer`, () =>
        problem(400, "VALIDATION_FAILED", {
          fieldErrors: [
            { path: "toEmployeeId", code: "assignee_lacks_module", message: "No view access" },
          ],
        }),
      ),
    );
    const user = userEvent.setup();
    openAssignments();
    await waitForRows();

    await user.click(screen.getByRole("button", { name: /^Transfer Customer/ }));
    const dialog = await screen.findByRole("dialog", { name: "Transfer assignment" });
    await user.type(within(dialog).getByRole("searchbox"), "Dev");
    await user.click(await within(dialog).findByRole("button", { name: /Dev Mehta/ }));
    await user.type(within(dialog).getByLabelText("Reason"), "Covering while Riya is away");
    await user.click(within(dialog).getByRole("button", { name: "Transfer assignment" }));

    expect(
      await within(dialog).findByText(
        "Dev Mehta needs Customers view access before records can be assigned to them. Grant it on the Access tab first.",
      ),
    ).toBeInTheDocument();
  });

  it("transfers to a picked employee and sends the target and reason", async () => {
    server.use(...adminDefaultHandlers());
    let body: unknown;
    server.use(
      http.post(`${API}/assignments/:assignmentId/transfer`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(riyaAssignments()[0]);
      }),
    );
    const user = userEvent.setup();
    openAssignments();
    await waitForRows();

    await user.click(screen.getByRole("button", { name: /^Transfer Customer/ }));
    const dialog = await screen.findByRole("dialog", { name: "Transfer assignment" });
    await user.type(within(dialog).getByRole("searchbox"), "Dev");
    await user.click(await within(dialog).findByRole("button", { name: /Dev Mehta/ }));
    await user.type(within(dialog).getByLabelText("Reason"), "Covering while Riya is away");
    await user.click(within(dialog).getByRole("button", { name: "Transfer assignment" }));

    expect(await screen.findByText("Assignment transferred.")).toBeInTheDocument();
    expect(body).toEqual({ toEmployeeId: DEV_ID, reason: "Covering while Riya is away" });
  });

  it("excludes the current assignee from transfer results", async () => {
    server.use(...adminDefaultHandlers());
    const user = userEvent.setup();
    openAssignments();
    await waitForRows();

    await user.click(screen.getByRole("button", { name: /^Transfer Customer/ }));
    const dialog = await screen.findByRole("dialog", { name: "Transfer assignment" });
    await user.type(within(dialog).getByRole("searchbox"), "Riya");
    expect(
      await within(dialog).findByRole("list", { name: "Matching employees" }),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /Riya Sharma/ })).not.toBeInTheDocument();
  });

  it("hides end and transfer without <module>.assign and hides bulk transfer", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () =>
        HttpResponse.json(makeGrantedUser(["employees.view", "employees.edit"])),
      ),
    );
    openAssignments();
    await waitForRows();

    expect(screen.queryByRole("button", { name: CUSTOMER_END })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Transfer Customer/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Bulk transfer" })).not.toBeInTheDocument();
  });

  it("hides bulk transfer below scope all, even with the assign permission", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () =>
        HttpResponse.json(
          makeUser({
            isOwner: false,
            permissions: [
              { key: "customers.assign", scope: "department" },
              { key: "employees.view", scope: "all" },
            ],
          }),
        ),
      ),
    );
    openAssignments();
    await waitForRows();

    expect(screen.queryByRole("button", { name: "Bulk transfer" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Transfer Customer/ })).toBeInTheDocument();
  });

  it("bulk transfer offers only scope-all types and sends the selected ones after confirmation", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () =>
        HttpResponse.json(
          makeUser({
            isOwner: false,
            permissions: [
              { key: "customers.assign", scope: "all" },
              { key: "hotels.assign", scope: "department" },
              { key: "employees.view", scope: "all" },
            ],
          }),
        ),
      ),
    );
    let body: unknown;
    server.use(
      http.post(`${API}/assignments/bulk-transfer`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ transferred: 2 });
      }),
    );
    const user = userEvent.setup();
    openAssignments();
    await waitForRows();

    await user.click(screen.getByRole("button", { name: "Bulk transfer" }));
    const dialog = await screen.findByRole("dialog", { name: "Bulk transfer assignments" });
    expect(within(dialog).getByRole("checkbox", { name: "Customer" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("checkbox", { name: "Hotel" })).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("checkbox", { name: "Customer" }));
    await user.type(within(dialog).getByRole("searchbox"), "Dev");
    await user.click(await within(dialog).findByRole("button", { name: /Dev Mehta/ }));
    await user.type(within(dialog).getByLabelText("Reason"), "Riya is leaving the team");
    await user.click(within(dialog).getByRole("button", { name: "Review transfer" }));

    const confirm = await screen.findByRole("dialog", { name: "Confirm bulk transfer" });
    expect(body).toBeUndefined();
    await user.click(within(confirm).getByRole("button", { name: "Confirm transfer" }));

    expect(await screen.findByText("Transferred 2 assignments.")).toBeInTheDocument();
    expect(body).toEqual({
      fromEmployeeId: RIYA_ID,
      toEmployeeId: DEV_ID,
      resourceTypes: ["CUSTOMER"],
      reason: "Riya is leaving the team",
    });
  });

  it("shows the loading state while the list is pending", async () => {
    server.use(...adminDefaultHandlers());
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(ASSIGNMENTS_URL, async () => {
        await gate;
        return HttpResponse.json([]);
      }),
    );
    openAssignments();

    expect(await screen.findByRole("status", { name: "Loading assignments" })).toBeInTheDocument();
    release();
    expect(await screen.findByText("No active assignments.")).toBeInTheDocument();
  });

  it("shows an error with Retry, and recovers when retried", async () => {
    server.use(...adminDefaultHandlers());
    let calls = 0;
    server.use(
      http.get(ASSIGNMENTS_URL, () => {
        calls += 1;
        if (calls <= 3) return problem(500, "INTERNAL_ERROR");
        return HttpResponse.json(riyaAssignments());
      }),
    );
    const user = userEvent.setup();
    openAssignments();

    const alert = await screen.findByRole("alert", {}, { timeout: 8000 });
    expect(alert).toHaveTextContent("Something went wrong.");
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByText("Handles the account", {}, { timeout: 3000 }),
    ).toBeInTheDocument();
  }, 15000);

  it("shows the forbidden state when the API refuses the list", async () => {
    server.use(...adminDefaultHandlers());
    server.use(http.get(ASSIGNMENTS_URL, () => problem(403, "FORBIDDEN")));
    openAssignments();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have permission for this action.",
    );
  });

  it("does not offer self as a transfer target for a non-owner", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () =>
        HttpResponse.json(
          makeUser({
            isOwner: false,
            employeeId: DEV_ID,
            permissions: [
              { key: "customers.assign", scope: "all" },
              { key: "employees.view", scope: "all" },
            ],
          }),
        ),
      ),
    );
    const user = userEvent.setup();
    openAssignments();
    await waitForRows();

    await user.click(screen.getByRole("button", { name: /^Transfer Customer/ }));
    const dialog = await screen.findByRole("dialog", { name: "Transfer assignment" });
    await user.type(within(dialog).getByRole("searchbox"), "Dev");
    expect(
      await within(dialog).findByRole("list", { name: "Matching employees" }),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /Dev Mehta/ })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /Lakshmi Iyer/ })).toBeInTheDocument();
  });
});
