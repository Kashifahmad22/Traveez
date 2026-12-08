import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { NOT_FOUND_MESSAGE } from "@/components/states/not-found-state";
import { SUPPLIER_HOTEL, supplierDetail } from "@/test/supplier-fixtures";
import { HOTEL_BASE, supplierDefaultHandlers } from "@/test/msw/supplier-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

// First renders cold-start the router and shell; allow more than the default 5s under parallel load.
vi.setConfig({ testTimeout: 20_000 });

registerMswLifecycle();

const DETAIL_PATH = `/catalog/hotels/${SUPPLIER_HOTEL}`;
const DETAIL_URL = `${HOTEL_BASE}/${SUPPLIER_HOTEL}`;

/** Serves the detail page for one supplier. */
function serveDetail(detail = supplierDetail()) {
  server.use(
    http.get(DETAIL_URL, () => HttpResponse.json(detail)),
    ...supplierDefaultHandlers(),
  );
}

/** Records the body of one write and answers with `reply`. */
function captureWrite(path: string, reply: () => Response) {
  const seen: { body: Record<string, unknown> | undefined; calls: number } = {
    body: undefined,
    calls: 0,
  };
  server.use(
    http.post(`${DETAIL_URL}${path}`, async ({ request }) => {
      seen.calls += 1;
      seen.body = (await request.json()) as Record<string, unknown>;
      return reply();
    }),
  );
  return seen;
}

describe("supplier detail: content", () => {
  it("shows the GST badge, and keeps the registered state apart from the location state", async () => {
    serveDetail();
    renderApp(DETAIL_PATH);
    expect(await screen.findByRole("heading", { level: 1, name: "Sea View Resort" })).toBeVisible();
    expect(
      screen.getByText("Unverified (entered, not checked)", { selector: "span" }),
    ).toBeVisible();

    const gst = screen.getByRole("region", { name: "GST registration" });
    expect(within(gst).getByText("Registered state (GST)").nextElementSibling).toHaveTextContent(
      "07",
    );
    const location = screen.getByRole("region", { name: "Location" });
    expect(
      within(location).getByText("State code (location)").nextElementSibling,
    ).toHaveTextContent("30");
    expect(location).toHaveTextContent("Location is not used for GST.");
  });

  it("shows Verified with who verified it and when", async () => {
    serveDetail(
      supplierDetail({
        gstVerification: "VERIFIED",
        verifiedGstStateCode: "07",
        gstVerifiedAt: "2026-11-21T09:30:00.000Z",
        gstVerifiedBy: { employeeId: "01970000-0000-7000-8000-0000000000aa", name: "Asha Verma" },
      }),
    );
    renderApp(DETAIL_PATH);
    expect(await screen.findByText("Verified", { selector: "span" })).toBeVisible();
    const gst = screen.getByRole("region", { name: "GST registration" });
    expect(gst).toHaveTextContent("Asha Verma on 21 Nov 2026");
    expect(within(gst).getByText("Verified registered state").nextElementSibling).toHaveTextContent(
      "07",
    );
  });

  it("shows no cost, rate, margin, bank or payment field", async () => {
    serveDetail(supplierDetail({ notes: null }));
    renderApp(DETAIL_PATH);
    await screen.findByRole("heading", { level: 1, name: "Sea View Resort" });
    expect(document.body.textContent ?? "").not.toMatch(
      /\b(cost|costs|margin|rate|rates|bank|payment|commission)\b/i,
    );
  });

  it("marks an empty field as Not set", async () => {
    serveDetail(supplierDetail({ legalName: null, email: null }));
    renderApp(DETAIL_PATH);
    await screen.findByRole("heading", { level: 1, name: "Sea View Resort" });
    const basics = screen.getByRole("region", { name: "Basics" });
    expect(within(basics).getByText("Legal name").nextElementSibling).toHaveTextContent("Not set");
  });
});

describe("supplier detail: actions follow allowedActions", () => {
  it("offers Edit, Verify GST and Archive when the server allows them", async () => {
    serveDetail();
    renderApp(DETAIL_PATH);
    expect(await screen.findByRole("link", { name: "Edit" })).toHaveAttribute(
      "href",
      `/catalog/hotels/${SUPPLIER_HOTEL}/edit`,
    );
    expect(screen.getByRole("button", { name: "Verify GST" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Archive" })).toBeVisible();
  });

  it("hides every action the server does not list", async () => {
    serveDetail(supplierDetail({ allowedActions: [] }));
    renderApp(DETAIL_PATH);
    await screen.findByRole("heading", { level: 1, name: "Sea View Resort" });
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Verify GST" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
  });

  it("hides Verify GST for a supplier that is not registered", async () => {
    serveDetail(supplierDetail({ gstStatus: "UNKNOWN", gstin: null, gstStateCode: null }));
    renderApp(DETAIL_PATH);
    await screen.findByRole("heading", { level: 1, name: "Sea View Resort" });
    expect(screen.queryByRole("button", { name: "Verify GST" })).toBeNull();
  });
});

describe("supplier detail: GST verification", () => {
  it("verifies with a reason at the record's version, and shows the new badge", async () => {
    serveDetail();
    const seen = captureWrite("/gst-verification", () =>
      HttpResponse.json(supplierDetail({ gstVerification: "VERIFIED", version: 2 })),
    );
    renderApp(DETAIL_PATH);
    await userEvent.click(await screen.findByRole("button", { name: "Verify GST" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(
      within(dialog).getByLabelText("Reason"),
      "Checked against the GST certificate",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Mark as verified" }));

    await waitFor(() => expect(seen.calls).toBe(1));
    expect(seen.body).toEqual({
      expectedVersion: 1,
      verified: true,
      reason: "Checked against the GST certificate",
    });
    expect(await screen.findByRole("status")).toHaveTextContent("GST registration verified.");
  });

  it("withdraws a verification with a reason", async () => {
    serveDetail(supplierDetail({ gstVerification: "VERIFIED", version: 3 }));
    const seen = captureWrite("/gst-verification", () =>
      HttpResponse.json(supplierDetail({ version: 4 })),
    );
    renderApp(DETAIL_PATH);
    await userEvent.click(await screen.findByRole("button", { name: "Withdraw verification" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Reason"), "Certificate expired");
    await userEvent.click(within(dialog).getByRole("button", { name: "Withdraw verification" }));

    await waitFor(() => expect(seen.calls).toBe(1));
    expect(seen.body).toEqual({
      expectedVersion: 3,
      verified: false,
      reason: "Certificate expired",
    });
  });

  it("asks for a reason of at least five characters before it sends", async () => {
    serveDetail();
    const seen = captureWrite("/gst-verification", () => HttpResponse.json(supplierDetail()));
    renderApp(DETAIL_PATH);
    await userEvent.click(await screen.findByRole("button", { name: "Verify GST" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Reason"), "ok");
    await userEvent.click(within(dialog).getByRole("button", { name: "Mark as verified" }));
    expect(await within(dialog).findByText(/at least 5|5 characters|too short/i)).toBeVisible();
    expect(seen.calls).toBe(0);
  });
});

describe("supplier detail: archive and restore", () => {
  it("archives with a reason and reports it", async () => {
    serveDetail();
    const seen = captureWrite("/archive", () =>
      HttpResponse.json(
        supplierDetail({ archived: true, allowedActions: ["restore"], version: 2 }),
      ),
    );
    renderApp(DETAIL_PATH);
    await userEvent.click(await screen.findByRole("button", { name: "Archive" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Reason"), "Duplicate entry");
    await userEvent.click(within(dialog).getByRole("button", { name: "Archive supplier" }));

    await waitFor(() => expect(seen.calls).toBe(1));
    expect(seen.body).toEqual({ reason: "Duplicate entry" });
    expect(await screen.findByRole("status")).toHaveTextContent("Supplier archived.");
  });

  it("restores an archived supplier", async () => {
    serveDetail(supplierDetail({ archived: true, allowedActions: ["restore"] }));
    const seen = captureWrite("/restore", () => HttpResponse.json(supplierDetail({ version: 2 })));
    renderApp(DETAIL_PATH);
    await userEvent.click(await screen.findByRole("button", { name: "Restore" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Reason"), "Back in business");
    await userEvent.click(within(dialog).getByRole("button", { name: "Restore supplier" }));

    await waitFor(() => expect(seen.calls).toBe(1));
    expect(await screen.findByRole("status")).toHaveTextContent("Supplier restored.");
  });

  it("explains an already-archived refusal from the server", async () => {
    serveDetail();
    server.use(
      http.post(`${DETAIL_URL}/archive`, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "already_archived", message: "x" }],
        }),
      ),
    );
    renderApp(DETAIL_PATH);
    await userEvent.click(await screen.findByRole("button", { name: "Archive" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Reason"), "Duplicate entry");
    await userEvent.click(within(dialog).getByRole("button", { name: "Archive supplier" }));
    expect(await within(dialog).findByText("This supplier is already archived.")).toBeVisible();
  });
});

describe("supplier detail: no access and missing", () => {
  it("shows the standard not-found view for a 404", async () => {
    server.use(
      http.get(DETAIL_URL, () => problem(404, "NOT_FOUND")),
      ...supplierDefaultHandlers(),
    );
    renderApp(DETAIL_PATH);
    expect(await screen.findByText(NOT_FOUND_MESSAGE)).toBeVisible();
  });

  it("shows the not-found view for a malformed id without calling the API", async () => {
    server.use(...supplierDefaultHandlers());
    renderApp("/catalog/hotels/not-a-uuid");
    expect(await screen.findByText(NOT_FOUND_MESSAGE)).toBeVisible();
  });
});
