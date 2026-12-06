import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  accessRequest,
  accessReview,
  CUSTOMER_TWO,
  customerPage,
  REQUEST_ID,
} from "@/test/customer-fixtures";
import { makeGrantedUser } from "@/test/fixtures";
import { API, customerDefaultHandlers } from "@/test/msw/customer-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

registerMswLifecycle();

const NOT_PENDING = {
  fieldErrors: [
    {
      path: "",
      code: "not_pending",
      message: "This request has already been decided or cancelled",
    },
  ],
};

/** Defaults go in their own call: a later server.use prepends, so overrides registered after it win. */
function useDefaults() {
  server.use(...customerDefaultHandlers());
}

describe("my access requests", () => {
  it("lists statuses, cancels a pending request and links to an approved customer", async () => {
    const approved = accessRequest({
      id: CUSTOMER_TWO,
      status: "APPROVED",
      decidedAt: "2026-12-05T10:00:00.000Z",
      customerId: CUSTOMER_TWO,
    });
    useDefaults();
    server.use(
      http.get(`${API}/customer-access-requests/mine`, () =>
        HttpResponse.json(customerPage([accessRequest(), approved])),
      ),
      http.post(`${API}/customer-access-requests/${REQUEST_ID}/cancel`, () =>
        HttpResponse.json(accessRequest({ status: "CANCELLED" })),
      ),
    );
    const user = userEvent.setup();
    renderApp("/sales/my-access-requests");
    const table = await screen.findByRole("table", { name: "My access requests" });
    expect(within(table).getByText("Pending")).toBeInTheDocument();
    expect(within(table).getByRole("link", { name: "Open customer" })).toHaveAttribute(
      "href",
      `/sales/customers/${CUSTOMER_TWO}`,
    );
    await user.click(within(table).getByRole("button", { name: "Cancel request" }));
    const dialog = screen.getByRole("dialog", { name: "Cancel this request?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel request" }));
    expect(await screen.findByText("Request cancelled.")).toBeInTheDocument();
  });

  it("shows the empty state when nothing was requested", async () => {
    server.use(...customerDefaultHandlers());
    renderApp("/sales/my-access-requests");
    expect(
      await screen.findByText("You have not asked for access to any customer."),
    ).toBeInTheDocument();
  });

  it("does not show a customer link for a request that is not approved", async () => {
    useDefaults();
    server.use(
      http.get(`${API}/customer-access-requests/mine`, () =>
        HttpResponse.json(
          customerPage([
            accessRequest({
              status: "REJECTED",
              decidedAt: "2026-12-05T10:00:00.000Z",
              decisionNote: "Not this time",
            }),
          ]),
        ),
      ),
    );
    renderApp("/sales/my-access-requests");
    expect(await screen.findByText("Not this time")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open customer" })).not.toBeInTheDocument();
  });
});

describe("access request queue", () => {
  it("asks for PENDING by default and shows the forbidden state for a 403", async () => {
    const seen: string[] = [];
    server.use(...customerDefaultHandlers());
    server.use(
      http.get(`${API}/customer-access-requests`, ({ request }) => {
        seen.push(new URL(request.url).search);
        return HttpResponse.json(customerPage([accessReview()], 1));
      }),
    );
    renderApp("/sales/access-requests");
    expect(await screen.findByRole("table", { name: "Access requests" })).toBeInTheDocument();
    expect(seen.some((search) => search.includes("status=PENDING"))).toBe(true);
  });

  it("shows the forbidden state for a 403", async () => {
    server.use(...customerDefaultHandlers());
    server.use(
      http.get(`${API}/customer-access-requests`, () =>
        problem(403, "FORBIDDEN", { requiredPermission: "customers.assign" }),
      ),
    );
    renderApp("/sales/access-requests");
    expect(
      await screen.findByText("You do not have permission for this action."),
    ).toBeInTheDocument();
  });

  it("approves with an optional note and reports it", async () => {
    const bodies: unknown[] = [];
    useDefaults();
    server.use(
      http.get(`${API}/customer-access-requests`, () =>
        HttpResponse.json(customerPage([accessReview()], 1)),
      ),
      http.post(`${API}/customer-access-requests/${REQUEST_ID}/approve`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(accessReview({ status: "APPROVED" }));
      }),
    );
    const user = userEvent.setup();
    renderApp("/sales/access-requests");
    await user.click(
      await screen.findByRole("button", { name: "Approve request from Riya Sharma" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Approve access request" });
    await user.click(within(dialog).getByRole("button", { name: "Approve access" }));
    expect(await screen.findByText("Access approved.")).toBeInTheDocument();
    expect(bodies).toEqual([{}]);
  });

  it("rejects only with a note of at least 5 characters", async () => {
    const bodies: unknown[] = [];
    useDefaults();
    server.use(
      http.get(`${API}/customer-access-requests`, () =>
        HttpResponse.json(customerPage([accessReview()], 1)),
      ),
      http.post(`${API}/customer-access-requests/${REQUEST_ID}/reject`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(
          accessReview({ status: "REJECTED", decisionNote: "Not in scope" }),
        );
      }),
    );
    const user = userEvent.setup();
    renderApp("/sales/access-requests");
    await user.click(
      await screen.findByRole("button", { name: "Reject request from Riya Sharma" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Reject access request" });
    await user.click(within(dialog).getByRole("button", { name: "Reject request" }));
    expect(
      await within(dialog).findByText("Please give a reason (min 5 characters)"),
    ).toBeInTheDocument();
    expect(bodies).toEqual([]);

    await user.type(within(dialog).getByLabelText("Reason for rejecting"), "Not in scope");
    await user.click(within(dialog).getByRole("button", { name: "Reject request" }));
    expect(await screen.findByText("Access rejected.")).toBeInTheDocument();
    expect(bodies).toEqual([{ note: "Not in scope" }]);
  });

  it("explains a 422 not_pending when someone decided first", async () => {
    useDefaults();
    server.use(
      http.get(`${API}/customer-access-requests`, () =>
        HttpResponse.json(customerPage([accessReview()], 1)),
      ),
      http.post(`${API}/customer-access-requests/${REQUEST_ID}/approve`, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", NOT_PENDING),
      ),
    );
    const user = userEvent.setup();
    renderApp("/sales/access-requests");
    await user.click(
      await screen.findByRole("button", { name: "Approve request from Riya Sharma" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Approve access request" });
    await user.click(within(dialog).getByRole("button", { name: "Approve access" }));
    expect(
      await within(dialog).findByText("This request has already been decided or cancelled."),
    ).toBeInTheDocument();
  });

  it("explains a 422 requester_scope_insufficient", async () => {
    useDefaults();
    server.use(
      http.get(`${API}/customer-access-requests`, () =>
        HttpResponse.json(customerPage([accessReview()], 1)),
      ),
      http.post(`${API}/customer-access-requests/${REQUEST_ID}/approve`, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [
            { path: "", code: "requester_scope_insufficient", message: "Cannot be granted" },
          ],
        }),
      ),
    );
    const user = userEvent.setup();
    renderApp("/sales/access-requests");
    await user.click(
      await screen.findByRole("button", { name: "Approve request from Riya Sharma" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Approve access request" });
    await user.click(within(dialog).getByRole("button", { name: "Approve access" }));
    expect(
      await within(dialog).findByText(/customer view access does not allow this/),
    ).toBeInTheDocument();
  });

  it("is available to a customers.assign holder", async () => {
    server.use(...customerDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(["customers.assign"]))),
    );
    renderApp("/sales/access-requests");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Access requests" }),
    ).toBeInTheDocument();
  });
});
