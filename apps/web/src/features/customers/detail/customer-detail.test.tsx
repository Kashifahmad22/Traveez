import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  CUSTOMER_ONE,
  customerDetail,
  customerPage,
  ownerCandidate,
} from "@/test/customer-fixtures";
import { makeGrantedUser } from "@/test/fixtures";
import { RIYA_ID } from "@/test/admin-fixtures";
import { API, customerDefaultHandlers } from "@/test/msw/customer-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { VERSION_CONFLICT_MESSAGE } from "../messages";

registerMswLifecycle();

const DETAIL_PATH = `/sales/customers/${CUSTOMER_ONE}`;

/** Serves one customer detail (GET) and records every mutation body sent to the given action. */
function serveCustomer(detail: ReturnType<typeof customerDetail>) {
  server.use(
    ...customerDefaultHandlers(),
    http.get(`${API}/customers/${CUSTOMER_ONE}`, () => HttpResponse.json(detail)),
  );
}

async function openDetail() {
  renderApp(DETAIL_PATH);
  return screen.findByRole("heading", { level: 1, name: "Meera Kapoor" });
}

describe("customer detail", () => {
  it("shows the not-found state for a missing or out-of-scope customer", async () => {
    server.use(
      ...customerDefaultHandlers(),
      http.get(`${API}/customers/${CUSTOMER_ONE}`, () => problem(404, "NOT_FOUND")),
    );
    renderApp(DETAIL_PATH);
    expect(await screen.findByText("Not found or no access.")).toBeInTheDocument();
  });

  it("does not call the API for a malformed id", async () => {
    let called = false;
    server.use(
      ...customerDefaultHandlers(),
      http.get(`${API}/customers/:id`, () => {
        called = true;
        return problem(404, "NOT_FOUND");
      }),
    );
    renderApp("/sales/customers/not-a-real-id");
    expect(await screen.findByText("Not found or no access.")).toBeInTheDocument();
    expect(called).toBe(false);
  });

  it("shows the buttons the server allows and no others", async () => {
    serveCustomer(customerDetail({ allowedActions: ["edit"] }));
    await openDetail();
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Archive" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Restore" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Transfer owner" })).not.toBeInTheDocument();
  });

  it("shows the archived badge and restore only for an archived customer the server allows to restore", async () => {
    serveCustomer(customerDetail({ archived: true, allowedActions: ["restore"] }));
    await openDetail();
    expect(screen.getByText("Archived")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("shows primary and alternate phones, owner and every optional field", async () => {
    serveCustomer(
      customerDetail({
        alternatePhones: ["+919123456789"],
        email: "meera@example.test",
        gstin: "27AAAPL1234C1ZV",
        stateCode: "27",
        tags: ["vip"],
      }),
    );
    await openDetail();
    expect(screen.getByText("+91 98765 43210")).toBeInTheDocument();
    expect(screen.getByText("+91 91234 56789")).toBeInTheDocument();
    expect(screen.getByText("meera@example.test")).toBeInTheDocument();
    expect(screen.getByText("27AAAPL1234C1ZV")).toBeInTheDocument();
    expect(screen.getByText("vip")).toBeInTheDocument();
    expect(screen.getAllByText("Asha Verma").length).toBeGreaterThan(0);
  });
});

describe("customer archive and restore", () => {
  it("requires a reason of at least 5 characters before calling the API", async () => {
    let posted = false;
    serveCustomer(customerDetail({ allowedActions: ["archive"] }));
    server.use(
      http.post(`${API}/customers/${CUSTOMER_ONE}/archive`, () => {
        posted = true;
        return HttpResponse.json(customerDetail({ archived: true, allowedActions: ["restore"] }));
      }),
    );
    const user = userEvent.setup();
    await openDetail();
    await user.click(screen.getByRole("button", { name: "Archive" }));
    const dialog = screen.getByRole("dialog", { name: "Archive customer" });
    await user.type(within(dialog).getByLabelText("Reason"), "abc");
    await user.click(within(dialog).getByRole("button", { name: "Archive customer" }));
    expect(
      await within(dialog).findByText("Please give a reason (min 5 characters)"),
    ).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it("archives with a reason and reports it", async () => {
    const bodies: unknown[] = [];
    serveCustomer(customerDetail({ allowedActions: ["archive"] }));
    server.use(
      http.post(`${API}/customers/${CUSTOMER_ONE}/archive`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(customerDetail({ archived: true, allowedActions: ["restore"] }));
      }),
    );
    const user = userEvent.setup();
    await openDetail();
    await user.click(screen.getByRole("button", { name: "Archive" }));
    const dialog = screen.getByRole("dialog", { name: "Archive customer" });
    await user.type(within(dialog).getByLabelText("Reason"), "Customer asked us to stop");
    await user.click(within(dialog).getByRole("button", { name: "Archive customer" }));
    expect(await screen.findByText("Customer archived.")).toBeInTheDocument();
    expect(bodies).toEqual([{ reason: "Customer asked us to stop" }]);
  });

  it("explains a 422 already_archived from the server", async () => {
    serveCustomer(customerDetail({ allowedActions: ["archive"] }));
    server.use(
      http.post(`${API}/customers/${CUSTOMER_ONE}/archive`, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [
            { path: "", code: "already_archived", message: "The customer is already archived" },
          ],
        }),
      ),
    );
    const user = userEvent.setup();
    await openDetail();
    await user.click(screen.getByRole("button", { name: "Archive" }));
    const dialog = screen.getByRole("dialog", { name: "Archive customer" });
    await user.type(within(dialog).getByLabelText("Reason"), "Customer asked us to stop");
    await user.click(within(dialog).getByRole("button", { name: "Archive customer" }));
    expect(
      await within(dialog).findByText("This customer is already archived."),
    ).toBeInTheDocument();
  });

  it("restores an archived customer", async () => {
    serveCustomer(customerDetail({ archived: true, allowedActions: ["restore"] }));
    server.use(
      http.post(`${API}/customers/${CUSTOMER_ONE}/restore`, () =>
        HttpResponse.json(customerDetail({ allowedActions: ["edit", "archive"] })),
      ),
    );
    const user = userEvent.setup();
    await openDetail();
    await user.click(screen.getByRole("button", { name: "Restore" }));
    const dialog = screen.getByRole("dialog", { name: "Restore customer" });
    await user.type(within(dialog).getByLabelText("Reason"), "Came back as a client");
    await user.click(within(dialog).getByRole("button", { name: "Restore customer" }));
    expect(await screen.findByText("Customer restored.")).toBeInTheDocument();
  });
});

describe("customer edit", () => {
  it("reports 'no changes' without calling the API", async () => {
    let patched = false;
    serveCustomer(customerDetail());
    server.use(
      http.patch(`${API}/customers/${CUSTOMER_ONE}`, () => {
        patched = true;
        return HttpResponse.json(customerDetail());
      }),
    );
    const user = userEvent.setup();
    await openDetail();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("No changes to save.")).toBeInTheDocument();
    expect(patched).toBe(false);
  });

  it("sends only the changed fields with expectedVersion", async () => {
    const bodies: unknown[] = [];
    serveCustomer(customerDetail());
    server.use(
      http.patch(`${API}/customers/${CUSTOMER_ONE}`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(customerDetail({ city: "Mumbai", version: 2 }));
      }),
    );
    const user = userEvent.setup();
    await openDetail();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const city = screen.getByLabelText("City (optional)");
    await user.clear(city);
    await user.type(city, "Mumbai");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("heading", { level: 1, name: "Meera Kapoor" });
    expect(bodies).toEqual([{ expectedVersion: 1, city: "Mumbai" }]);
  });

  it("on a version conflict shows the message and reloads the server's version without overwriting", async () => {
    let version = 1;
    let city = "Pune";
    server.use(
      ...customerDefaultHandlers(),
      http.get(`${API}/customers/${CUSTOMER_ONE}`, () =>
        HttpResponse.json(customerDetail({ version, city })),
      ),
      http.patch(`${API}/customers/${CUSTOMER_ONE}`, () =>
        problem(409, "VERSION_CONFLICT", { currentRevision: "2" }),
      ),
    );
    const user = userEvent.setup();
    await openDetail();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.clear(screen.getByLabelText("City (optional)"));
    await user.type(screen.getByLabelText("City (optional)"), "Mumbai");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(VERSION_CONFLICT_MESSAGE)).toBeInTheDocument();
    expect(screen.getByLabelText("City (optional)")).toHaveValue("Mumbai");

    version = 2;
    city = "Delhi";
    await user.click(screen.getByRole("button", { name: "Reload latest" }));
    expect(await screen.findByDisplayValue("Delhi")).toBeInTheDocument();
    expect(screen.queryByText(VERSION_CONFLICT_MESSAGE)).not.toBeInTheDocument();
  });
});

/** Eligible candidates for a transfer, recorded per request so tests can see the search text sent. */
function serveCandidates(items: ReturnType<typeof ownerCandidate>[]) {
  const searches: string[] = [];
  server.use(
    http.get(`${API}/customers/${CUSTOMER_ONE}/transfer-candidates`, ({ request }) => {
      searches.push(new URL(request.url).search);
      return HttpResponse.json(customerPage(items));
    }),
  );
  return searches;
}

describe("owner transfer gating", () => {
  it("is offered when the server allows transfer_owner, without employees.view", async () => {
    server.use(
      http.get(`${API}/me`, () =>
        HttpResponse.json(makeGrantedUser(["customers.view", "customers.assign"])),
      ),
    );
    serveCustomer(customerDetail({ allowedActions: ["transfer_owner"] }));
    await openDetail();
    expect(screen.getByRole("button", { name: "Transfer owner" })).toBeInTheDocument();
  });

  it("is hidden when the server does not allow it", async () => {
    serveCustomer(customerDetail({ allowedActions: ["edit"] }));
    await openDetail();
    expect(screen.queryByRole("button", { name: "Transfer owner" })).not.toBeInTheDocument();
  });
});

describe("owner transfer", () => {
  /** Opens the transfer dialog, picks Riya from the candidates, gives a reason and submits. */
  async function transferToRiya(reason: string) {
    const user = userEvent.setup();
    await openDetail();
    await user.click(screen.getByRole("button", { name: "Transfer owner" }));
    const dialog = screen.getByRole("dialog", { name: "Transfer ownership" });
    await user.click(await within(dialog).findByRole("button", { name: /Riya Sharma/ }));
    await user.type(within(dialog).getByLabelText("Reason"), reason);
    await user.click(within(dialog).getByRole("button", { name: "Transfer ownership" }));
    return dialog;
  }

  it("lists eligible employees with their department and sends employeeId, reason and expectedVersion", async () => {
    const bodies: unknown[] = [];
    serveCustomer(customerDetail({ version: 3, allowedActions: ["transfer_owner"] }));
    serveCandidates([ownerCandidate()]);
    server.use(
      http.post(`${API}/customers/${CUSTOMER_ONE}/owner`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(
          customerDetail({
            version: 4,
            owner: { employeeId: RIYA_ID, name: "Riya Sharma" },
            allowedActions: ["edit"],
          }),
        );
      }),
    );
    const user = userEvent.setup();
    await openDetail();
    await user.click(screen.getByRole("button", { name: "Transfer owner" }));
    const dialog = screen.getByRole("dialog", { name: "Transfer ownership" });
    expect(
      await within(dialog).findByRole("button", { name: /Riya Sharma.*Sales/ }),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /Riya Sharma/ }));
    await user.type(within(dialog).getByLabelText("Reason"), "Riya now handles this client");
    await user.click(within(dialog).getByRole("button", { name: "Transfer ownership" }));
    expect(await screen.findByText("Ownership transferred.")).toBeInTheDocument();
    expect(bodies).toEqual([
      { employeeId: RIYA_ID, reason: "Riya now handles this client", expectedVersion: 3 },
    ]);
    expect(screen.getByText("Owner: Riya Sharma")).toBeInTheDocument();
  });

  it("searches the candidates with q as the user types", async () => {
    serveCustomer(customerDetail({ allowedActions: ["transfer_owner"] }));
    const searches = serveCandidates([ownerCandidate()]);
    const user = userEvent.setup();
    await openDetail();
    await user.click(screen.getByRole("button", { name: "Transfer owner" }));
    const dialog = screen.getByRole("dialog", { name: "Transfer ownership" });
    await user.type(within(dialog).getByLabelText("New owner"), "Riya");
    await waitFor(() => expect(searches.some((search) => search.includes("q=Riya"))).toBe(true));
  });

  it("shows the empty state when nobody is eligible", async () => {
    serveCustomer(customerDetail({ allowedActions: ["transfer_owner"] }));
    serveCandidates([]);
    const user = userEvent.setup();
    await openDetail();
    await user.click(screen.getByRole("button", { name: "Transfer owner" }));
    const dialog = screen.getByRole("dialog", { name: "Transfer ownership" });
    expect(await within(dialog).findByText("No eligible employees.")).toBeInTheDocument();
  });

  it("on invalid_owner shows the field error, clears the choice and reloads the candidates", async () => {
    serveCustomer(customerDetail({ allowedActions: ["transfer_owner"] }));
    let candidateReads = 0;
    server.use(
      http.get(`${API}/customers/${CUSTOMER_ONE}/transfer-candidates`, () => {
        candidateReads += 1;
        return HttpResponse.json(customerPage([ownerCandidate()]));
      }),
      http.post(`${API}/customers/${CUSTOMER_ONE}/owner`, () =>
        problem(400, "VALIDATION_FAILED", {
          fieldErrors: [
            { path: "employeeId", code: "invalid_owner", message: "Riya is suspended" },
          ],
        }),
      ),
    );
    const dialog = await transferToRiya("Riya now handles this client");
    expect(await within(dialog).findByText("Riya is suspended")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /Riya Sharma/ })).toBeInTheDocument();
    expect(candidateReads).toBeGreaterThanOrEqual(2);
  });

  it("shows VERSION_CONFLICT inside the dialog and does not change the owner", async () => {
    serveCustomer(customerDetail({ allowedActions: ["transfer_owner"] }));
    serveCandidates([ownerCandidate()]);
    server.use(
      http.post(`${API}/customers/${CUSTOMER_ONE}/owner`, () =>
        problem(409, "VERSION_CONFLICT", { currentRevision: "2" }),
      ),
    );
    const dialog = await transferToRiya("Riya now handles this client");
    expect(await within(dialog).findByText(VERSION_CONFLICT_MESSAGE)).toBeInTheDocument();
    expect(screen.getByText("Owner: Asha Verma")).toBeInTheDocument();
  });
});
