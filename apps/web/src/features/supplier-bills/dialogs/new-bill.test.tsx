import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { permissionKey, type CurrentUser, type SensitivePermission } from "@ghar/contracts";
import { todayInIst } from "@/features/payments/dates";
import { BOOKING_ONE, bookingDetail } from "@/test/booking-fixtures";
import { bookingService, bookingServiceList, SERVICE_ONE } from "@/test/booking-service-fixtures";
import { makeGrantedUser } from "@/test/fixtures";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { BILLS_URL, BILL_URL } from "@/test/msw/supplier-bill-handlers";
import { SERVICES_URL } from "@/test/msw/booking-service-handlers";
import { HOTEL_BASE, OTHER_BASE, TRANSPORT_BASE } from "@/test/msw/supplier-handlers";
import { renderApp } from "@/test/render-app";
import { supplierPage, supplierSummary, SUPPLIER_HOTEL } from "@/test/supplier-fixtures";
import { BILL_INR, supplierBillDetail } from "@/test/supplier-bill-fixtures";

registerMswLifecycle();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SENSITIVE: SensitivePermission = "sensitive.supplier_payments";
const FINANCE_VIEW = permissionKey("finance", "view");
const FINANCE_CREATE = permissionKey("finance", "create");

/** Staff user with these keys; sensitive key granted when asked. */
function serveStaff(keys: string[], withSensitive = true) {
  server.use(
    http.get("/api/v1/me", () =>
      HttpResponse.json(
        makeGrantedUser(keys, {
          sensitive: (withSensitive ? [SENSITIVE] : []) as CurrentUser["sensitive"],
        }),
      ),
    ),
  );
}

function serveSupplierLists(hotels = [supplierSummary()]) {
  server.use(
    http.get(HOTEL_BASE, () => HttpResponse.json(supplierPage(hotels))),
    http.get(TRANSPORT_BASE, () => HttpResponse.json(supplierPage([]))),
    http.get(OTHER_BASE, () => HttpResponse.json(supplierPage([]))),
  );
}

const SUPPLIER_KEYS = [FINANCE_VIEW, FINANCE_CREATE, permissionKey("hotels", "view")];

/** Opens the New bill dialog from the list page (the list is empty). */
async function openFromList(keys = SUPPLIER_KEYS) {
  serveStaff(keys);
  serveSupplierLists();
  const user = userEvent.setup();
  renderApp("/finance/supplier-bills");
  await screen.findByText("No supplier bills yet.");
  await user.click(screen.getByRole("button", { name: "New bill" }));
  const dialog = await screen.findByRole("dialog", { name: "New supplier bill" });
  return { user, dialog };
}

describe("new supplier bill: payload", () => {
  it("INR bill: sends the GST included and the ITC flag, then opens the bill with a notice", async () => {
    const bodies: Record<string, unknown>[] = [];
    server.use(
      http.post(BILLS_URL, async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(supplierBillDetail({ billNo: "SV/2026/200" }), { status: 201 });
      }),
      http.get(BILL_URL(BILL_INR), () =>
        HttpResponse.json(supplierBillDetail({ billNo: "SV/2026/200" })),
      ),
    );
    const { user, dialog } = await openFromList();

    await user.selectOptions(within(dialog).getByLabelText("Supplier"), SUPPLIER_HOTEL);
    await user.type(within(dialog).getByLabelText("Bill number"), "SV/2026/200");
    await user.type(within(dialog).getByLabelText("Amount"), "45,000.00");
    await user.type(within(dialog).getByLabelText("GST included"), "2,250.00");
    await user.click(within(dialog).getByLabelText("ITC claimable"));
    await user.click(within(dialog).getByRole("button", { name: "Save bill" }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      supplierId: SUPPLIER_HOTEL,
      billNo: "SV/2026/200",
      billDate: todayInIst(),
      currency: "INR",
      amountMinor: "4500000",
      gstMinor: "225000",
      itcEligible: true,
    });
    expect(
      await screen.findByRole("heading", { level: 1, name: "Bill SV/2026/200" }),
    ).toBeInTheDocument();
    expect(await screen.findByRole("status")).toHaveTextContent("Bill saved.");
  });

  it("INR bill requires the GST included and sends nothing without it", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post(BILLS_URL, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(supplierBillDetail(), { status: 201 });
      }),
    );
    const { user, dialog } = await openFromList();
    await user.selectOptions(within(dialog).getByLabelText("Supplier"), SUPPLIER_HOTEL);
    await user.type(within(dialog).getByLabelText("Bill number"), "SV/9");
    await user.type(within(dialog).getByLabelText("Amount"), "1,000");
    await user.click(within(dialog).getByRole("button", { name: "Save bill" }));
    expect(
      await within(dialog).findByText("Enter the GST included, or 0 if there is none."),
    ).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });

  it("THB bill: hides GST and ITC, and sends neither field", async () => {
    const bodies: Record<string, unknown>[] = [];
    server.use(
      http.post(BILLS_URL, async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(supplierBillDetail({ currency: "THB" }), { status: 201 });
      }),
      http.get(BILL_URL(BILL_INR), () => HttpResponse.json(supplierBillDetail())),
    );
    const { user, dialog } = await openFromList();
    await user.selectOptions(within(dialog).getByLabelText("Currency"), "THB");
    expect(within(dialog).queryByLabelText("GST included")).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("ITC claimable")).not.toBeInTheDocument();

    await user.selectOptions(within(dialog).getByLabelText("Supplier"), SUPPLIER_HOTEL);
    await user.type(within(dialog).getByLabelText("Bill number"), "BKK-7781");
    await user.type(within(dialog).getByLabelText("Amount"), "1,250.50");
    await user.click(within(dialog).getByRole("button", { name: "Save bill" }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      supplierId: SUPPLIER_HOTEL,
      billNo: "BKK-7781",
      billDate: todayInIst(),
      currency: "THB",
      amountMinor: "125050",
    });
    expect(Object.keys(bodies[0] ?? {})).not.toContain("gstMinor");
    expect(Object.keys(bodies[0] ?? {})).not.toContain("itcEligible");
  });

  it("offers suppliers grouped by the family the caller can reach", async () => {
    const { dialog } = await openFromList();
    const select = within(dialog).getByLabelText("Supplier");
    const group = select.querySelector('optgroup[label="Hotel suppliers"]');
    expect(group).not.toBeNull();
    expect(
      within(group as HTMLElement).getByRole("option", { name: "Sea View Resort" }),
    ).toBeInTheDocument();
    expect(select.querySelector('optgroup[label="Transport vendors"]')).toBeNull();
  });

  it("says so when the caller cannot reach any supplier directory", async () => {
    serveStaff([FINANCE_VIEW, FINANCE_CREATE]);
    serveSupplierLists([]);
    const user = userEvent.setup();
    renderApp("/finance/supplier-bills");
    await screen.findByText("No supplier bills yet.");
    await user.click(screen.getByRole("button", { name: "New bill" }));
    const dialog = await screen.findByRole("dialog", { name: "New supplier bill" });
    expect(
      within(dialog).getByText("You need access to the supplier directory to choose a supplier."),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Supplier")).toBeDisabled();
  });
});

describe("new supplier bill: from a booking service", () => {
  it("is prefilled with the booking, the service line and its supplier, and sends both ids", async () => {
    const bodies: Record<string, unknown>[] = [];
    const service = bookingService({
      id: SERVICE_ONE,
      lineNo: 1,
      category: "HOTEL",
      status: "CONFIRMED",
      confirmationRef: "HX-4471",
      allowedTransitions: ["CANCELLED"],
      supplier: { supplierId: SUPPLIER_HOTEL, name: "Sea View Resort", category: "HOTEL" },
    });
    serveStaff([
      "bookings.view",
      "operations.view",
      FINANCE_VIEW,
      FINANCE_CREATE,
      permissionKey("hotels", "view"),
    ]);
    serveSupplierLists();
    server.use(
      http.get(`/api/v1/bookings/${BOOKING_ONE}`, () => HttpResponse.json(bookingDetail())),
      http.get(SERVICES_URL(BOOKING_ONE), () => HttpResponse.json(bookingServiceList([service]))),
      http.post(BILLS_URL, async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(supplierBillDetail(), { status: 201 });
      }),
      http.get(BILL_URL(BILL_INR), () => HttpResponse.json(supplierBillDetail())),
    );
    const user = userEvent.setup();
    renderApp(`/trips/bookings/${BOOKING_ONE}`);
    await screen.findByRole("heading", { level: 1, name: /^Booking B-/ });
    await user.click(await screen.findByRole("button", { name: "Record supplier bill" }));

    const dialog = await screen.findByRole("dialog", { name: "New supplier bill" });
    expect(
      within(dialog).getByText(/Booking B-2026-0001, service line 1: Hotel stay/),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Supplier")).toHaveValue(SUPPLIER_HOTEL);

    await user.type(within(dialog).getByLabelText("Bill number"), "SV/2026/114");
    await user.type(within(dialog).getByLabelText("Amount"), "45,000.00");
    await user.type(within(dialog).getByLabelText("GST included"), "2,250.00");
    await user.click(within(dialog).getByRole("button", { name: "Save bill" }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      bookingId: BOOKING_ONE,
      bookingServiceId: SERVICE_ONE,
      supplierId: SUPPLIER_HOTEL,
      amountMinor: "4500000",
      gstMinor: "225000",
    });
    expect(bodies[0]?.idempotencyKey).toBeUndefined();
    expect(String(bodies[0]?.bookingServiceId)).toMatch(UUID);
  });

  it("hides Record supplier bill without the sensitive key", async () => {
    const service = bookingService({
      id: SERVICE_ONE,
      status: "CONFIRMED",
      confirmationRef: "HX-4471",
      allowedTransitions: ["CANCELLED"],
    });
    serveStaff(["bookings.view", "operations.view", FINANCE_VIEW, FINANCE_CREATE], false);
    server.use(
      http.get(`/api/v1/bookings/${BOOKING_ONE}`, () => HttpResponse.json(bookingDetail())),
      http.get(SERVICES_URL(BOOKING_ONE), () => HttpResponse.json(bookingServiceList([service]))),
    );
    renderApp(`/trips/bookings/${BOOKING_ONE}`);
    await screen.findByRole("heading", { level: 1, name: /^Booking B-/ });
    await screen.findByRole("table", { name: "Booking services" });
    expect(screen.queryByRole("button", { name: "Record supplier bill" })).not.toBeInTheDocument();
  });
});
