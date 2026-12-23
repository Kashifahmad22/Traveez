import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { permissionKey, type CurrentUser, type SensitivePermission } from "@ghar/contracts";
import { makeGrantedUser, makeUser } from "@/test/fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { BILLS_URL } from "@/test/msw/supplier-bill-handlers";
import { renderApp } from "@/test/render-app";
import {
  BILL_INR,
  BILL_THB,
  supplierBillList,
  supplierBillSummary,
} from "@/test/supplier-bill-fixtures";
import { visibleNav } from "@/app/shell/access";
import { NAV_GROUPS } from "@/app/shell/nav-config";
import { FORBIDDEN_MESSAGE } from "@/components/states/forbidden-state";
import { SUPPLIER_PAYMENTS_ACCESS_MESSAGE } from "../messages";

registerMswLifecycle();

const FINANCE_VIEW = permissionKey("finance", "view");
const FINANCE_CREATE = permissionKey("finance", "create");
const SUPPLIER_PAYMENTS = "sensitive.supplier_payments" as SensitivePermission;

/** A signed-in staff user with these keys and sensitive permissions (the owner has everything). */
function serveStaff(keys: string[], sensitive: string[] = []) {
  server.use(
    http.get("/api/v1/me", () =>
      HttpResponse.json(
        makeGrantedUser(keys, { sensitive: sensitive as CurrentUser["sensitive"] }),
      ),
    ),
  );
}

function serveBills(onRequest?: (url: URL) => void) {
  server.use(
    http.get(BILLS_URL, ({ request }) => {
      onRequest?.(new URL(request.url));
      return HttpResponse.json(
        supplierBillList([
          supplierBillSummary(),
          supplierBillSummary({
            id: BILL_THB,
            billNo: "BKK-7781",
            currency: "THB",
            amountMinor: "125050",
            gstMinor: null,
            itcEligible: false,
            status: "PAID",
            settledMinor: "125050",
            outstandingMinor: "0",
            overdue: false,
            dueDate: null,
            supplier: { supplierId: BILL_THB, name: "Bangkok Transfers", category: "TRANSPORT" },
          }),
        ]),
      );
    }),
  );
}

describe("supplier bills list", () => {
  it("shows the table with server amounts in the bill's currency, badges and detail links", async () => {
    serveBills();
    renderApp("/finance/supplier-bills");

    const table = await screen.findByRole("table", { name: "Supplier bills" });
    expect(screen.getByRole("heading", { level: 1, name: "Supplier bills" })).toBeInTheDocument();
    const [, inrRow, thbRow] = within(table).getAllByRole("row");
    if (!inrRow || !thbRow) throw new Error("expected two bill rows");
    const inr = within(inrRow);
    expect(inr.getByRole("link", { name: "SV/2026/114" })).toHaveAttribute(
      "href",
      `/finance/supplier-bills/${BILL_INR}`,
    );
    expect(inr.getByText("₹45,000.00")).toBeInTheDocument();
    expect(inr.getByText("₹35,000.00")).toBeInTheDocument();
    expect(inr.getByText("Partly paid")).toBeInTheDocument();
    expect(inr.getByText("Overdue")).toBeInTheDocument();
    expect(inr.getByText("Sea View Resort")).toBeInTheDocument();

    const thb = within(thbRow);
    expect(thb.getByRole("link", { name: "BKK-7781" })).toHaveAttribute(
      "href",
      `/finance/supplier-bills/${BILL_THB}`,
    );
    expect(thb.getByText("1,250.50 THB")).toBeInTheDocument();
    expect(thb.getByText("Paid")).toBeInTheDocument();
    expect(thb.queryByText("Overdue")).not.toBeInTheDocument();
  });

  it("sends the status and overdue filters to the API and reads them back from the URL", async () => {
    const requests: URL[] = [];
    serveBills((url) => requests.push(url));
    const user = userEvent.setup();
    renderApp("/finance/supplier-bills");
    await screen.findByRole("table", { name: "Supplier bills" });

    await user.selectOptions(screen.getByLabelText("Status"), "UNPAID");
    await waitFor(() => expect(requests.at(-1)?.searchParams.get("status")).toBe("UNPAID"));
    await user.click(screen.getByRole("checkbox", { name: "Overdue only" }));
    await waitFor(() => expect(requests.at(-1)?.searchParams.get("overdue")).toBe("true"));
    expect(requests.at(-1)?.searchParams.get("page")).toBe("1");
    expect(requests.at(-1)?.searchParams.get("pageSize")).toBe("25");
  });

  it("shows the empty state, with the filter wording when filters are on", async () => {
    server.use(http.get(BILLS_URL, () => HttpResponse.json(supplierBillList([]))));
    const user = userEvent.setup();
    renderApp("/finance/supplier-bills");
    expect(await screen.findByText("No supplier bills yet.")).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Overdue only" }));
    expect(await screen.findByText("No supplier bills match these filters.")).toBeInTheDocument();
  });

  it("shows the supplier payments copy when the API refuses the sensitive key", async () => {
    server.use(
      http.get(BILLS_URL, () =>
        problem(403, "FORBIDDEN", { requiredPermission: "sensitive.supplier_payments" }),
      ),
    );
    renderApp("/finance/supplier-bills");
    expect(await screen.findByText(SUPPLIER_PAYMENTS_ACCESS_MESSAGE)).toBeInTheDocument();
  });

  it("shows the error state with retry for a failed load", async () => {
    server.use(http.get(BILLS_URL, () => problem(500, "INTERNAL")));
    renderApp("/finance/supplier-bills");
    expect(await screen.findByRole("alert", undefined, { timeout: 8000 })).toHaveTextContent(
      "Something went wrong.",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("hides New bill without finance.create, even with the sensitive key", async () => {
    serveBills();
    serveStaff([FINANCE_VIEW], [SUPPLIER_PAYMENTS]);
    renderApp("/finance/supplier-bills");
    await screen.findByRole("table", { name: "Supplier bills" });
    expect(screen.queryByRole("button", { name: "New bill" })).not.toBeInTheDocument();
  });

  it("shows New bill when both the finance key and the sensitive key are held", async () => {
    serveBills();
    serveStaff([FINANCE_VIEW, FINANCE_CREATE], [SUPPLIER_PAYMENTS]);
    renderApp("/finance/supplier-bills");
    expect(await screen.findByRole("button", { name: "New bill" })).toBeInTheDocument();
  });

  it("is hidden from the nav without the sensitive key, and the page is refused", async () => {
    const withoutSensitive = makeGrantedUser([FINANCE_VIEW]);
    const labels = visibleNav(withoutSensitive).flatMap((group) =>
      group.items.map((item) => item.label),
    );
    expect(labels).not.toContain("Supplier bills");
    expect(NAV_GROUPS.flatMap((g) => g.items).map((i) => i.to)).toContain(
      "/finance/supplier-bills",
    );

    serveStaff([FINANCE_VIEW], []);
    renderApp("/finance/supplier-bills");
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Supplier bills" })).not.toBeInTheDocument();
  });

  it("is listed in the nav for the owner", () => {
    const labels = visibleNav(makeUser()).flatMap((group) => group.items.map((item) => item.label));
    expect(labels).toContain("Supplier bills");
  });
});
