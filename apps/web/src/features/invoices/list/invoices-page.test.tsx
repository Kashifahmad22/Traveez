import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { renderApp } from "@/test/render-app";
import { formatPaiseInr } from "@/features/quotations/money";
import { invoicePage, invoiceSummary } from "@/test/invoice-fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { serveStaff } from "@/features/payments/payment-test-helpers";
import { INVOICES_URL, INVOICE_PERMISSIONS, INVOICE_SENSITIVE } from "../invoice-test-helpers";

registerMswLifecycle();

const INVOICE_PATH = "/finance/invoices";

async function openList(handler: Parameters<typeof server.use>[0] | undefined, seen: URL[] = []) {
  serveStaff(INVOICE_PERMISSIONS, INVOICE_SENSITIVE);
  server.use(
    http.get(INVOICES_URL, ({ request }) => {
      const url = new URL(request.url);
      seen.push(url);
      return HttpResponse.json(
        invoicePage([
          invoiceSummary(),
          invoiceSummary({
            id: "01970000-0000-7000-8000-00000000a002",
            number: "INV/2026-27/0002",
            draft: false,
            status: "CREDITED",
            balancePaise: "0",
            creditedPaise: "1050000",
          }),
        ]),
      );
    }),
  );
  if (handler) server.use(handler);
  renderApp(INVOICE_PATH);
  return screen.findByRole("heading", { level: 1, name: "Invoices" });
}

describe("invoices list", () => {
  it("shows the rows with the server's numbers, a draft badge, and links to each invoice", async () => {
    await openList(undefined);
    const table = await screen.findByRole("table", { name: "Invoices" });
    const draftRow = within(table).getByRole("row", { name: /DINV\/2026-27\/0001/ });
    expect(within(draftRow).getByRole("link", { name: "DINV/2026-27/0001" })).toHaveAttribute(
      "href",
      "/finance/invoices/01970000-0000-7000-8000-00000000a001",
    );
    expect(within(draftRow).getByText("Draft")).toBeInTheDocument();
    expect(within(draftRow).getByText("Meera Iyer")).toBeInTheDocument();
    expect(within(draftRow).getByText("B-2026-0001")).toBeInTheDocument();
    expect(within(draftRow).getAllByText(formatPaiseInr("1050000"))).toHaveLength(2);
    const taxRow = within(table).getByRole("row", { name: /INV\/2026-27\/0002/ });
    expect(within(taxRow).getByText("Credited")).toBeInTheDocument();
    expect(within(taxRow).queryByText("Draft")).not.toBeInTheDocument();
  });

  it("filters by status and sends the status to the API", async () => {
    const seen: URL[] = [];
    await openList(undefined, seen);
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText("Status"), "CREDITED");
    await waitFor(() =>
      expect(seen.some((u) => u.searchParams.get("status") === "CREDITED")).toBe(true),
    );
    expect(seen.at(-1)?.searchParams.get("page")).toBe("1");
  });

  it("pages with the server's total and requests the next page", async () => {
    const seen: URL[] = [];
    serveStaff(INVOICE_PERMISSIONS, INVOICE_SENSITIVE);
    server.use(
      http.get(INVOICES_URL, ({ request }) => {
        const url = new URL(request.url);
        seen.push(url);
        return HttpResponse.json(
          invoicePage([invoiceSummary()], 30, Number(url.searchParams.get("page") ?? "1")),
        );
      }),
    );
    renderApp(INVOICE_PATH);
    await screen.findByRole("table", { name: "Invoices" });
    const user = userEvent.setup();
    const nav = screen.getByRole("navigation", { name: "Pagination" });
    expect(within(nav).getByText("Page 1 of 2")).toBeInTheDocument();
    await user.click(within(nav).getByRole("button", { name: "Next" }));
    await waitFor(() => expect(seen.some((u) => u.searchParams.get("page") === "2")).toBe(true));
  });

  it("says so when there are no invoices and when a filter matches none", async () => {
    serveStaff(INVOICE_PERMISSIONS, INVOICE_SENSITIVE);
    server.use(http.get(INVOICES_URL, () => HttpResponse.json(invoicePage([]))));
    renderApp(INVOICE_PATH);
    expect(await screen.findByText("No invoices yet.")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText("Status"), "ISSUED");
    expect(await screen.findByText("No invoices match this filter.")).toBeInTheDocument();
  });

  it("shows the error state with retry when the list fails", async () => {
    // A 5xx is retried twice by the query client before the error shows (about 3 seconds).
    await openList(http.get(INVOICES_URL, () => problem(500, "INTERNAL_ERROR")));
    expect(await screen.findByRole("alert", {}, { timeout: 4500 })).toHaveTextContent(
      "Something went wrong.",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  }, 10_000);

  it("shows the no-permission copy when the API refuses the list", async () => {
    serveStaff(INVOICE_PERMISSIONS, INVOICE_SENSITIVE);
    server.use(
      http.get(INVOICES_URL, () =>
        problem(403, "FORBIDDEN", { requiredPermission: "finance.view" }),
      ),
    );
    renderApp(INVOICE_PATH);
    expect(
      await screen.findByRole("heading", { name: "You do not have permission to see invoices." }),
    ).toBeInTheDocument();
  });
});
