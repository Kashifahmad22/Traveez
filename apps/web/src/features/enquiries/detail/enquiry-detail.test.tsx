import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { CUSTOMER_ONE } from "@/test/customer-fixtures";
import { enquiryDetail, ENQUIRY_ONE } from "@/test/enquiry-fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { CUSTOMER_ARCHIVED_MESSAGE } from "@/features/customers/messages";
import {
  DETAIL_PATH,
  DETAIL_URL,
  openEnquiry,
  serveEnquiry,
  serveUserWith,
  STATUS_URL,
} from "../enquiry-test-helpers";
import { INVALID_TRANSITION_MESSAGE } from "../enquiry-messages";

registerMswLifecycle();

function optionLabels(select: HTMLElement): string[] {
  return within(select)
    .getAllByRole("option")
    .map((option) => option.textContent ?? "");
}

/** Captures the body of the next status POST and answers with the given view. */
function captureStatus(view = enquiryDetail({ status: "QUALIFIED", version: 4 })) {
  const seen: { body: Record<string, unknown> | undefined } = { body: undefined };
  server.use(
    http.post(STATUS_URL, async ({ request }) => {
      seen.body = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json(view);
    }),
  );
  return seen;
}

describe("enquiry detail: states", () => {
  it("shows the loading state while the enquiry loads", async () => {
    server.use(
      http.get(DETAIL_URL, async () => {
        await delay("infinite");
        return HttpResponse.json(enquiryDetail());
      }),
    );
    renderApp(DETAIL_PATH);
    expect(await screen.findByRole("status", { name: "Loading enquiry" })).toBeInTheDocument();
  });

  it("shows the not-found state for an enquiry outside the caller's scope", async () => {
    server.use(http.get(DETAIL_URL, () => problem(404, "NOT_FOUND")));
    renderApp(DETAIL_PATH);
    expect(await screen.findByText("Not found or no access.")).toBeInTheDocument();
  });

  it("shows an error with Retry after three failed attempts, and recovers on Retry", async () => {
    let calls = 0;
    serveEnquiry([
      http.get(DETAIL_URL, () => {
        calls += 1;
        if (calls <= 3) return problem(500, "INTERNAL_ERROR");
        return HttpResponse.json(enquiryDetail());
      }),
    ]);
    const user = userEvent.setup();
    renderApp(DETAIL_PATH);
    await user.click(await screen.findByRole("button", { name: "Retry" }, { timeout: 8000 }));
    expect(
      await screen.findByRole(
        "heading",
        { level: 1, name: "Enquiry for Meera Kapoor" },
        { timeout: 8000 },
      ),
    ).toBeInTheDocument();
  });

  it("renders nothing from a response that breaks the contract", async () => {
    server.use(http.get(DETAIL_URL, () => HttpResponse.json({ id: ENQUIRY_ONE, status: "NOPE" })));
    renderApp(DETAIL_PATH);
    expect(
      await screen.findByText("Something went wrong.", {}, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Enquiry for/ })).toBeNull();
    expect(screen.queryByText("Beach resort, late check-out.")).toBeNull();
  });
});

describe("enquiry detail: status", () => {
  it("offers only the server's transition targets for the current status", async () => {
    serveEnquiry([], { status: "NEW" });
    await openEnquiry();
    const form = screen.getByRole("form", { name: "Change status" });
    expect(optionLabels(within(form).getByLabelText("New status"))).toEqual([
      "Choose a status",
      "Contacted",
      "Qualified",
      "Lost",
    ]);
  });

  it("offers nothing to change when the status is final (WON)", async () => {
    serveEnquiry([], { status: "WON" });
    await openEnquiry();
    expect(screen.queryByRole("form", { name: "Change status" })).toBeNull();
  });

  it("hides the status control when the server does not allow a change", async () => {
    serveEnquiry([], { allowedActions: ["edit"] });
    await openEnquiry();
    expect(screen.queryByRole("form", { name: "Change status" })).toBeNull();
  });

  it("requires a reason for LOST and sends nothing until one is chosen", async () => {
    serveEnquiry([], { status: "NEW" });
    const seen = captureStatus();
    const user = userEvent.setup();
    await openEnquiry();
    const form = screen.getByRole("form", { name: "Change status" });
    await user.selectOptions(within(form).getByLabelText("New status"), "LOST");
    await user.click(within(form).getByRole("button", { name: "Change status" }));
    expect(await within(form).findByText("Choose why it was lost")).toBeInTheDocument();
    expect(seen.body).toBeUndefined();
  });

  it("sends the target, the reason and the version it loaded", async () => {
    serveEnquiry([], { status: "NEW", version: 3 });
    const seen = captureStatus(enquiryDetail({ status: "LOST", version: 4, lostReason: "PRICE" }));
    const user = userEvent.setup();
    await openEnquiry();
    const form = screen.getByRole("form", { name: "Change status" });
    await user.selectOptions(within(form).getByLabelText("New status"), "LOST");
    await user.selectOptions(within(form).getByLabelText("Why was it lost?"), "PRICE");
    await user.click(within(form).getByRole("button", { name: "Change status" }));
    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toEqual({ expectedVersion: 3, to: "LOST", lostReason: "PRICE" });
    expect(await within(form).findByText("Status changed to Lost.")).toBeInTheDocument();
  });

  it("explains an invalid transition in plain words", async () => {
    serveEnquiry([], { status: "NEW" });
    server.use(
      http.post(STATUS_URL, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "invalid_transition", message: "server text" }],
        }),
      ),
    );
    const user = userEvent.setup();
    await openEnquiry();
    const form = screen.getByRole("form", { name: "Change status" });
    await user.selectOptions(within(form).getByLabelText("New status"), "QUALIFIED");
    await user.click(within(form).getByRole("button", { name: "Change status" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent(INVALID_TRANSITION_MESSAGE);
  });

  it("shows the customer_archived copy when the customer is archived", async () => {
    serveEnquiry([], { status: "NEW" });
    server.use(
      http.post(STATUS_URL, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "customer_archived", message: "server text" }],
        }),
      ),
    );
    const user = userEvent.setup();
    await openEnquiry();
    const form = screen.getByRole("form", { name: "Change status" });
    await user.selectOptions(within(form).getByLabelText("New status"), "QUALIFIED");
    await user.click(within(form).getByRole("button", { name: "Change status" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent(CUSTOMER_ARCHIVED_MESSAGE);
    expect(CUSTOMER_ARCHIVED_MESSAGE).toBe(
      "This customer is archived. Restore the customer before making changes.",
    );
  });
});

describe("enquiry detail: permission-aware actions", () => {
  it("offers Edit, Reassign and Archive exactly as allowedActions says", async () => {
    serveEnquiry([], { allowedActions: ["edit", "transfer_owner", "archive"] });
    await openEnquiry();
    expect(screen.getByRole("link", { name: "Edit" })).toHaveAttribute(
      "href",
      `/sales/enquiries/${ENQUIRY_ONE}/edit`,
    );
    expect(screen.getByRole("button", { name: "Reassign" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Archive" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
  });

  it("offers none of them when the server allows nothing", async () => {
    serveEnquiry([], { allowedActions: [] });
    await openEnquiry();
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reassign" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
  });

  it("offers Restore on an archived enquiry, and not Edit", async () => {
    serveEnquiry([], { archived: true, allowedActions: ["restore"] });
    await openEnquiry();
    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
    expect(screen.getByText("Archived")).toBeInTheDocument();
  });

  it("links the customer only to users with customers.view", async () => {
    serveUserWith(["enquiries.view", "enquiries.edit"]);
    serveEnquiry();
    await openEnquiry();
    expect(screen.queryByRole("link", { name: "Meera Kapoor" })).toBeNull();
    expect(screen.getByText("+91 98765 43210")).toBeInTheDocument();
  });

  it("shows the customer link to users with customers.view", async () => {
    serveEnquiry();
    await openEnquiry();
    expect(screen.getByRole("link", { name: "Meera Kapoor" })).toHaveAttribute(
      "href",
      `/sales/customers/${CUSTOMER_ONE}`,
    );
  });

  it("archives with a reason the contract accepts", async () => {
    serveEnquiry([], { allowedActions: ["archive"], version: 3 });
    let body: Record<string, unknown> | undefined;
    server.use(
      http.post(`${DETAIL_URL}/archive`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(enquiryDetail({ archived: true, allowedActions: ["restore"] }));
      }),
    );
    const user = userEvent.setup();
    await openEnquiry();
    await user.click(screen.getByRole("button", { name: "Archive" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox"), "Customer went quiet");
    await user.click(within(dialog).getByRole("button", { name: "Archive enquiry" }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toEqual({ reason: "Customer went quiet" });
  });

  it("changes the priority with the version it loaded", async () => {
    serveEnquiry([], { version: 5, priority: "NORMAL" });
    let body: Record<string, unknown> | undefined;
    server.use(
      http.patch(DETAIL_URL, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(enquiryDetail({ priority: "HIGH", version: 6 }));
      }),
    );
    const user = userEvent.setup();
    await openEnquiry();
    const form = screen.getByRole("form", { name: "Priority" });
    await user.selectOptions(within(form).getByLabelText("Priority"), "HIGH");
    await user.click(within(form).getByRole("button", { name: "Update priority" }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toEqual({ expectedVersion: 5, priority: "HIGH" });
  });
});
