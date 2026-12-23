import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse, type HttpHandler } from "msw";
import { describe, expect, it } from "vitest";
import type { BookingService, BookingServiceList } from "@ghar/contracts";
import { BOOKING_SERVICE_FORBIDDEN_KEY } from "@ghar/contracts";
import { BOOKING_ONE, bookingDetail } from "@/test/booking-fixtures";
import {
  SERVICE_ONE,
  SERVICE_THREE,
  SERVICE_TWO,
  bookingService,
  bookingServiceList,
  serviceSupplier,
} from "@/test/booking-service-fixtures";
import { uid } from "@/test/admin-fixtures";
import { SERVICES_URL } from "@/test/msw/booking-service-handlers";
import { HOTEL_BASE } from "@/test/msw/supplier-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import {
  SUPPLIER_HOTEL,
  SUPPLIER_HOTEL_TWO,
  supplierPage,
  supplierSummary,
} from "@/test/supplier-fixtures";
import { serveBooking, serveUserKeys, openBooking } from "../booking-test-helpers";
import { BOOKING_NOT_FOUND_MESSAGE } from "../messages";
import { SERVICE_CONFLICT_MESSAGE, SERVICES_REFUSED_MESSAGE } from "./messages";

registerMswLifecycle();

const SERVICE_URL = (serviceId: string) => `${SERVICES_URL(BOOKING_ONE)}/${serviceId}`;

/** Serves the list for GET; extra handlers (moves, edits, adds) go first. */
function serveServices(list: BookingServiceList, handlers: HttpHandler[] = []) {
  server.use(
    ...handlers,
    http.get(SERVICES_URL(BOOKING_ONE), () => HttpResponse.json(list)),
  );
}

/** Opens the booking with the list served; waits for the summary line, which the list renders with. */
async function openServices(list: BookingServiceList) {
  serveBooking(bookingDetail());
  serveServices(list);
  await openBooking();
  await screen.findByText(/confirmed|No active services/);
  return screen.queryByRole("table", { name: "Booking services" }) ?? document.body;
}

/** The group (tbody) for one service, found by its description. */
function serviceGroup(description: string): HTMLElement {
  const group = screen.getByText(description, { selector: "td" }).closest("tbody");
  if (!group) throw new Error(`no service row for ${description}`);
  return group as HTMLElement;
}

function buttonNames(scope: HTMLElement): string[] {
  return within(scope)
    .getAllByRole("button")
    .map((button) => button.textContent ?? "");
}

const region = () => screen.getByRole("region", { name: "Supplier confirmations" });

describe("supplier confirmations: list and summary", () => {
  it("shows the summary without cancelled services and one row per service in line order", async () => {
    const services = [
      bookingService({
        id: SERVICE_ONE,
        lineNo: 1,
        status: "PENDING",
        allowedTransitions: ["REQUESTED", "CANCELLED"],
        description: "Hotel stay, Goa beach resort",
      }),
      bookingService({
        id: SERVICE_TWO,
        lineNo: 2,
        category: "TRANSPORT",
        status: "CONFIRMED",
        description: "Airport transfer",
        confirmationRef: "HX-4471",
        supplier: { supplierId: SUPPLIER_HOTEL, name: "Goa Cabs", category: "TRANSPORT" },
        serviceStart: "2026-12-20",
        serviceEnd: "2026-12-20",
        allowedTransitions: ["CANCELLED"],
      }),
      bookingService({
        id: SERVICE_THREE,
        lineNo: 3,
        category: "ACTIVITY",
        status: "CONFIRMED",
        description: "Sunset cruise",
        confirmationRef: "ACT-9",
        allowedTransitions: ["CANCELLED"],
      }),
      bookingService({
        id: uid(0x8404),
        lineNo: 4,
        category: "OTHER",
        status: "CANCELLED",
        description: "Old visa fee",
        allowedTransitions: [],
      }),
    ];
    const table = await openServices(bookingServiceList(services));

    expect(within(region()).getByText("2 of 3 confirmed · 1 open")).toBeInTheDocument();
    const [first, second, third, fourth] = within(table).getAllByRole("rowgroup").slice(1);
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(third).toBeDefined();
    expect(fourth).toBeDefined();
    expect(
      within(first as HTMLElement).getByText("Hotel stay, Goa beach resort"),
    ).toBeInTheDocument();
    expect(within(second as HTMLElement).getByText("Airport transfer")).toBeInTheDocument();
    expect(within(second as HTMLElement).getByText("Transport")).toBeInTheDocument();
    expect(within(second as HTMLElement).getByText("HX-4471")).toBeInTheDocument();
    expect(within(second as HTMLElement).getByText("Goa Cabs")).toBeInTheDocument();
    expect(
      within(second as HTMLElement).getByText("20 Dec 2026 to 20 Dec 2026"),
    ).toBeInTheDocument();
    expect(within(third as HTMLElement).getByText("ACT-9")).toBeInTheDocument();
    expect(within(fourth as HTMLElement).getByText("Cancelled")).toBeInTheDocument();
  });

  it("names the columns in the table", async () => {
    const table = await openServices(
      bookingServiceList([bookingService({ allowedTransitions: [] })]),
    );
    for (const column of [
      "Line",
      "Category",
      "Description",
      "Qty",
      "Status",
      "Confirmation reference",
      "Supplier",
      "Service dates",
    ]) {
      expect(within(table).getByRole("columnheader", { name: column })).toBeInTheDocument();
    }
  });

  it("shows an empty state, and Add service only when canAdd", async () => {
    await openServices(bookingServiceList([], { canAdd: true }));
    expect(within(region()).getByText("No services yet.", { exact: false })).toBeInTheDocument();
    expect(within(region()).getByRole("button", { name: "Add service" })).toBeInTheDocument();
    expect(within(region()).getByText("No active services")).toBeInTheDocument();
  });

  it("hides Add service when the caller cannot add", async () => {
    await openServices(bookingServiceList([], { canAdd: false }));
    expect(within(region()).queryByRole("button", { name: "Add service" })).not.toBeInTheDocument();
  });

  it("expands the history, oldest first", async () => {
    const user = userEvent.setup();
    const service = bookingService({
      status: "REQUESTED",
      allowedTransitions: ["CONFIRMED"],
      history: [
        {
          id: "01970000-0000-7000-8000-000000008411",
          fromStatus: null,
          toStatus: "PENDING",
          confirmationRef: null,
          reason: null,
          actor: { employeeId: SERVICE_ONE, name: "Asha Verma" },
          at: "2026-12-09T08:00:00.000Z",
        },
        {
          id: "01970000-0000-7000-8000-000000008412",
          fromStatus: "PENDING",
          toStatus: "REQUESTED",
          confirmationRef: null,
          reason: null,
          actor: { employeeId: SERVICE_TWO, name: "Ravi Kumar" },
          at: "2026-12-09T09:00:00.000Z",
        },
      ],
    });
    await openServices(bookingServiceList([service]));
    const group = serviceGroup("Hotel stay, Goa beach resort");
    const toggle = within(group).getByRole("button", { name: "History (2)" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const items = within(screen.getByRole("list", { name: "Service history" })).getAllByRole(
      "listitem",
    );
    expect(items[0]).toHaveTextContent("Created as Pending");
    expect(items[1]).toHaveTextContent("Pending to Requested");
    expect(items[1]).toHaveTextContent("Ravi Kumar");
  });

  it("shows the reason on a failed move in the history", async () => {
    const user = userEvent.setup();
    const service = bookingService({
      status: "FAILED",
      allowedTransitions: ["REQUESTED", "CANCELLED"],
      history: [
        {
          id: "01970000-0000-7000-8000-000000008421",
          fromStatus: "REQUESTED",
          toStatus: "FAILED",
          confirmationRef: null,
          reason: "No rooms on those dates",
          actor: { employeeId: SERVICE_ONE, name: "Asha Verma" },
          at: "2026-12-09T09:00:00.000Z",
        },
      ],
    });
    await openServices(bookingServiceList([service]));
    await user.click(
      within(serviceGroup("Hotel stay, Goa beach resort")).getByRole("button", {
        name: "History (1)",
      }),
    );
    expect(screen.getByText("Reason: No rooms on those dates")).toBeInTheDocument();
  });

  it("shows an error with a retry for a server failure (after the client's retries)", async () => {
    serveBooking(bookingDetail());
    server.use(http.get(SERVICES_URL(BOOKING_ONE), () => problem(500, "INTERNAL_ERROR")));
    await openBooking();
    expect(
      await screen.findByRole("button", { name: "Retry" }, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Booking services" })).not.toBeInTheDocument();
  }, 15000);

  it("shows the no-permission copy for a 403 and no list", async () => {
    serveBooking(bookingDetail());
    server.use(http.get(SERVICES_URL(BOOKING_ONE), () => problem(403, "FORBIDDEN")));
    await openBooking();
    expect(await screen.findByText(SERVICES_REFUSED_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Booking services" })).not.toBeInTheDocument();
  });

  it("renders nothing for a 404; the page's own not-found copy covers it", async () => {
    serveBooking(bookingDetail());
    server.use(http.get(SERVICES_URL(BOOKING_ONE), () => problem(404, "NOT_FOUND")));
    await openBooking();
    expect(
      await screen.findByRole("heading", { level: 1, name: /^Booking B-/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Supplier confirmations" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(BOOKING_NOT_FOUND_MESSAGE)).not.toBeInTheDocument();
  });

  it("is hidden without operations.view and makes no request", async () => {
    let requested = false;
    serveUserKeys(["bookings.view", "quotations.view", "customers.view", "enquiries.view"]);
    serveBooking(bookingDetail());
    server.use(
      http.get(SERVICES_URL(BOOKING_ONE), () => {
        requested = true;
        return HttpResponse.json(bookingServiceList([]));
      }),
    );
    await openBooking();
    expect(
      screen.queryByRole("region", { name: "Supplier confirmations" }),
    ).not.toBeInTheDocument();
    expect(requested).toBe(false);
  });

  it("the section's own copy carries no cost-side wording", async () => {
    await openServices(
      bookingServiceList([
        bookingService({
          status: "CONFIRMED",
          confirmationRef: "HX-4471",
          supplier: serviceSupplier(),
          allowedTransitions: ["CANCELLED"],
        }),
      ]),
    );
    expect(region().textContent ?? "").not.toMatch(
      /\b(cost|costs|markup|margin|landed|net cost|potential ITC|rate|price|tax|payment)\b/i,
    );
  });
});

describe("supplier confirmations: actions follow allowedTransitions", () => {
  it("offers no move button when the API allows none", async () => {
    await openServices(
      bookingServiceList([bookingService({ status: "CANCELLED", allowedTransitions: [] })]),
    );
    expect(buttonNames(serviceGroup("Hotel stay, Goa beach resort"))).toEqual([
      "Record supplier bill",
      "History (1)",
    ]);
  });

  it("PENDING offers Mark requested and Cancel service", async () => {
    await openServices(
      bookingServiceList([
        bookingService({ status: "PENDING", allowedTransitions: ["REQUESTED", "CANCELLED"] }),
      ]),
    );
    expect(buttonNames(serviceGroup("Hotel stay, Goa beach resort"))).toEqual([
      "Mark requested",
      "Cancel service",
      "Record supplier bill",
      "History (1)",
    ]);
  });

  it("REQUESTED offers Confirm, Waitlist, Mark failed and Cancel service", async () => {
    await openServices(
      bookingServiceList([
        bookingService({
          status: "REQUESTED",
          allowedTransitions: ["CONFIRMED", "WAITLISTED", "FAILED", "CANCELLED"],
        }),
      ]),
    );
    expect(buttonNames(serviceGroup("Hotel stay, Goa beach resort"))).toEqual([
      "Confirm",
      "Waitlist",
      "Mark failed",
      "Cancel service",
      "Record supplier bill",
      "History (1)",
    ]);
  });

  it("FAILED offers Request again and Cancel service", async () => {
    await openServices(
      bookingServiceList([
        bookingService({ status: "FAILED", allowedTransitions: ["REQUESTED", "CANCELLED"] }),
      ]),
    );
    expect(buttonNames(serviceGroup("Hotel stay, Goa beach resort"))).toEqual([
      "Request again",
      "Cancel service",
      "Record supplier bill",
      "History (1)",
    ]);
  });

  it("shows Edit details only when canEdit", async () => {
    await openServices(
      bookingServiceList([bookingService({ canEdit: true, allowedTransitions: [] })]),
    );
    expect(
      within(serviceGroup("Hotel stay, Goa beach resort")).getByRole("button", {
        name: "Edit details",
      }),
    ).toBeInTheDocument();
  });
});

describe("supplier confirmations: confirm, reasons and direct moves", () => {
  it("Confirm requires the reference and sends it with the version", async () => {
    const user = userEvent.setup();
    let body: unknown;
    await openServices(
      bookingServiceList([
        bookingService({
          status: "REQUESTED",
          version: 2,
          allowedTransitions: ["CONFIRMED", "CANCELLED"],
        }),
      ]),
    );
    server.use(
      http.post(`${SERVICE_URL(SERVICE_ONE)}/status`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(bookingService({ status: "CONFIRMED", version: 3 }));
      }),
    );
    await user.click(
      within(serviceGroup("Hotel stay, Goa beach resort")).getByRole("button", { name: "Confirm" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Confirm service" });
    await user.click(within(dialog).getByRole("button", { name: "Confirm service" }));
    expect(
      await within(dialog).findByText("Enter the supplier's confirmation reference."),
    ).toBeInTheDocument();
    expect(body).toBeUndefined();

    await user.type(within(dialog).getByLabelText("Confirmation reference"), "HX-4471");
    await user.click(within(dialog).getByRole("button", { name: "Confirm service" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Service confirmed.");
    expect(body).toEqual({ expectedVersion: 2, status: "CONFIRMED", confirmationRef: "HX-4471" });
  });

  it("Mark failed needs a reason of at least 5 characters and sends it", async () => {
    const user = userEvent.setup();
    let body: unknown;
    await openServices(
      bookingServiceList([
        bookingService({
          status: "REQUESTED",
          version: 2,
          allowedTransitions: ["CONFIRMED", "FAILED", "CANCELLED"],
        }),
      ]),
    );
    server.use(
      http.post(`${SERVICE_URL(SERVICE_ONE)}/status`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(bookingService({ status: "FAILED", version: 3 }));
      }),
    );
    await user.click(
      within(serviceGroup("Hotel stay, Goa beach resort")).getByRole("button", {
        name: "Mark failed",
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Mark failed" });
    await user.type(within(dialog).getByLabelText("Reason"), "Ab");
    await user.click(within(dialog).getByRole("button", { name: "Mark failed" }));
    expect(
      await within(dialog).findByText("Give a reason of at least 5 characters."),
    ).toBeInTheDocument();
    expect(body).toBeUndefined();

    await user.clear(within(dialog).getByLabelText("Reason"));
    await user.type(within(dialog).getByLabelText("Reason"), "No rooms on those dates");
    await user.click(within(dialog).getByRole("button", { name: "Mark failed" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Service marked failed.");
    expect(body).toEqual({
      expectedVersion: 2,
      status: "FAILED",
      reason: "No rooms on those dates",
    });
  });

  it("Cancel service needs a reason and says it was cancelled", async () => {
    const user = userEvent.setup();
    let body: unknown;
    await openServices(
      bookingServiceList([
        bookingService({
          status: "PENDING",
          version: 1,
          allowedTransitions: ["REQUESTED", "CANCELLED"],
        }),
      ]),
    );
    server.use(
      http.post(`${SERVICE_URL(SERVICE_ONE)}/status`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(bookingService({ status: "CANCELLED", version: 2 }));
      }),
    );
    await user.click(
      within(serviceGroup("Hotel stay, Goa beach resort")).getByRole("button", {
        name: "Cancel service",
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Cancel service" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel service" }));
    expect(await within(dialog).findByText(/Give a reason of at least 5/)).toBeInTheDocument();
    expect(body).toBeUndefined();
    await user.type(within(dialog).getByLabelText("Reason"), "Client dropped the trip");
    await user.click(within(dialog).getByRole("button", { name: "Cancel service" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Service cancelled.");
    expect(body).toEqual({
      expectedVersion: 1,
      status: "CANCELLED",
      reason: "Client dropped the trip",
    });
  });

  it.each([
    {
      button: "Mark requested",
      from: "PENDING" as const,
      to: "REQUESTED",
      notice: "Service marked requested.",
    },
    {
      button: "Waitlist",
      from: "REQUESTED" as const,
      to: "WAITLISTED",
      notice: "Service waitlisted.",
    },
    {
      button: "Request again",
      from: "FAILED" as const,
      to: "REQUESTED",
      notice: "Service requested again.",
    },
  ])("$button sends only expectedVersion and the target", async ({ button, from, to, notice }) => {
    const user = userEvent.setup();
    let body: unknown;
    const transitions = {
      PENDING: ["REQUESTED", "CANCELLED"],
      REQUESTED: ["WAITLISTED", "CANCELLED"],
      FAILED: ["REQUESTED", "CANCELLED"],
    } as const;
    await openServices(
      bookingServiceList([
        bookingService({ status: from, version: 5, allowedTransitions: [...transitions[from]] }),
      ]),
    );
    server.use(
      http.post(`${SERVICE_URL(SERVICE_ONE)}/status`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(
          bookingService({ status: to as BookingService["status"], version: 6 }),
        );
      }),
    );
    await user.click(
      within(serviceGroup("Hotel stay, Goa beach resort")).getByRole("button", { name: button }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(notice);
    expect(body).toEqual({ expectedVersion: 5, status: to });
  });
});

describe("supplier confirmations: edit", () => {
  const suppliers = () =>
    server.use(
      http.get(HOTEL_BASE, () =>
        HttpResponse.json(
          supplierPage([
            supplierSummary({ id: SUPPLIER_HOTEL, name: "Sea View Resort" }),
            supplierSummary({ id: SUPPLIER_HOTEL_TWO, name: "Lagoon Inn" }),
          ]),
        ),
      ),
    );

  it("sends only the changed fields with expectedVersion", async () => {
    const user = userEvent.setup();
    let body: unknown;
    suppliers();
    await openServices(
      bookingServiceList([
        bookingService({
          canEdit: true,
          version: 4,
          supplier: serviceSupplier("Sea View Resort"),
          allowedTransitions: [],
        }),
      ]),
    );
    server.use(
      http.patch(SERVICE_URL(SERVICE_ONE), async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(bookingService({ version: 5 }));
      }),
    );
    await user.click(
      within(serviceGroup("Hotel stay, Goa beach resort")).getByRole("button", {
        name: "Edit details",
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Edit service" });
    const picker = await within(dialog).findByRole("combobox", { name: "Supplier" });
    await within(dialog).findByRole("option", { name: "Lagoon Inn" });
    await user.selectOptions(picker, "Lagoon Inn");
    await user.type(within(dialog).getByLabelText("Notes"), "Late check-in");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Service updated.");
    expect(body).toEqual({
      expectedVersion: 4,
      supplierId: SUPPLIER_HOTEL_TWO,
      notes: "Late check-in",
    });
  });

  it("clears a date by sending null, and sends nothing when nothing changed", async () => {
    const user = userEvent.setup();
    const bodies: unknown[] = [];
    suppliers();
    await openServices(
      bookingServiceList([bookingService({ canEdit: true, version: 2, allowedTransitions: [] })]),
    );
    server.use(
      http.patch(SERVICE_URL(SERVICE_ONE), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(bookingService({ version: 3 }));
      }),
    );
    await user.click(
      within(serviceGroup("Hotel stay, Goa beach resort")).getByRole("button", {
        name: "Edit details",
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Edit service" });
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await within(dialog).findByText("No changes to save.")).toBeInTheDocument();
    expect(bodies).toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText("Service end"), { target: { value: "" } });
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Service updated.");
    expect(bodies).toEqual([{ expectedVersion: 2, serviceEnd: null }]);
  });

  it("refuses an end before the start without a request", async () => {
    const user = userEvent.setup();
    suppliers();
    let patched = false;
    await openServices(
      bookingServiceList([bookingService({ canEdit: true, allowedTransitions: [] })]),
    );
    server.use(
      http.patch(SERVICE_URL(SERVICE_ONE), () => {
        patched = true;
        return HttpResponse.json(bookingService());
      }),
    );
    await user.click(
      within(serviceGroup("Hotel stay, Goa beach resort")).getByRole("button", {
        name: "Edit details",
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Edit service" });
    fireEvent.change(within(dialog).getByLabelText("Service start"), {
      target: { value: "2026-12-25" },
    });
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await within(dialog).findByText("Ends before it starts.")).toBeInTheDocument();
    expect(patched).toBe(false);
  });

  it("hides the supplier without access to the family, and does not send it", async () => {
    const user = userEvent.setup();
    let body: unknown;
    serveUserKeys(["bookings.view", "operations.view", "operations.edit"]);
    serveBooking(bookingDetail());
    serveServices(
      bookingServiceList([bookingService({ canEdit: true, version: 7, allowedTransitions: [] })]),
      [
        http.patch(SERVICE_URL(SERVICE_ONE), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(bookingService({ version: 8 }));
        }),
      ],
    );
    await openBooking();
    await screen.findByRole("table", { name: "Booking services" });
    await user.click(
      within(serviceGroup("Hotel stay, Goa beach resort")).getByRole("button", {
        name: "Edit details",
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Edit service" });
    expect(within(dialog).queryByRole("combobox", { name: "Supplier" })).not.toBeInTheDocument();
    expect(
      within(dialog).getByText("Ask a manager with supplier access to set the supplier."),
    ).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Notes"), "Ask for a high floor");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Service updated.");
    expect(body).toEqual({ expectedVersion: 7, notes: "Ask for a high floor" });
  });
});

describe("supplier confirmations: add service", () => {
  it("sends category, description and quantity and says so", async () => {
    const user = userEvent.setup();
    let body: unknown;
    await openServices(bookingServiceList([], { canAdd: true }));
    server.use(
      http.post(SERVICES_URL(BOOKING_ONE), async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(
          bookingService({
            id: SERVICE_TWO,
            lineNo: 2,
            source: "MANUAL",
            category: "ACTIVITY",
            description: "Sunset cruise",
          }),
          { status: 201 },
        );
      }),
    );
    await user.click(within(region()).getByRole("button", { name: "Add service" }));
    const dialog = await screen.findByRole("dialog", { name: "Add service" });
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Category" }),
      "ACTIVITY",
    );
    await user.type(within(dialog).getByLabelText("Description"), "Sunset cruise");
    fireEvent.change(within(dialog).getByLabelText("Quantity"), { target: { value: "0" } });
    await user.click(within(dialog).getByRole("button", { name: "Add service" }));
    expect(
      await within(dialog).findByText("Enter a whole number from 1 to 999."),
    ).toBeInTheDocument();
    expect(body).toBeUndefined();

    fireEvent.change(within(dialog).getByLabelText("Quantity"), { target: { value: "2" } });
    await user.click(within(dialog).getByRole("button", { name: "Add service" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Service added.");
    expect(body).toEqual({ category: "ACTIVITY", description: "Sunset cruise", quantity: 2 });
  });
});

describe("supplier confirmations: error mapping", () => {
  it("a 422 business rule shows its plain copy, never the server text", async () => {
    const user = userEvent.setup();
    await openServices(
      bookingServiceList([
        bookingService({ status: "REQUESTED", allowedTransitions: ["WAITLISTED"] }),
      ]),
    );
    server.use(
      http.post(`${SERVICE_URL(SERVICE_ONE)}/status`, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "invalid_transition", message: "raw server text" }],
        }),
      ),
    );
    await user.click(
      within(serviceGroup("Hotel stay, Goa beach resort")).getByRole("button", {
        name: "Waitlist",
      }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The service cannot move to that status");
    expect(alert).not.toHaveTextContent("raw server text");
  });

  it("a 409 offers a reload of the latest services", async () => {
    const user = userEvent.setup();
    let listed = 1;
    serveBooking(bookingDetail());
    server.use(
      http.get(SERVICES_URL(BOOKING_ONE), () => {
        listed += 1;
        return HttpResponse.json(
          bookingServiceList([
            bookingService({ status: "PENDING", allowedTransitions: ["REQUESTED"] }),
          ]),
        );
      }),
      http.post(`${SERVICE_URL(SERVICE_ONE)}/status`, () => problem(409, "VERSION_CONFLICT")),
    );
    await openBooking();
    await user.click(
      within(await screen.findByRole("table", { name: "Booking services" })).getByRole("button", {
        name: "Mark requested",
      }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(SERVICE_CONFLICT_MESSAGE);
    const before = listed;
    await user.click(within(alert).getByRole("button", { name: "Reload latest" }));
    await screen.findByRole("table", { name: "Booking services" });
    expect(listed).toBeGreaterThan(before);
  });

  it("a 404 on a move shows the page's not-found copy", async () => {
    const user = userEvent.setup();
    await openServices(
      bookingServiceList([
        bookingService({ status: "PENDING", allowedTransitions: ["REQUESTED"] }),
      ]),
    );
    server.use(http.post(`${SERVICE_URL(SERVICE_ONE)}/status`, () => problem(404, "NOT_FOUND")));
    await user.click(
      within(serviceGroup("Hotel stay, Goa beach resort")).getByRole("button", {
        name: "Mark requested",
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(BOOKING_NOT_FOUND_MESSAGE);
  });
});

describe("supplier confirmations: fixtures", () => {
  it("carry no cost, rate, price, tax, payment or contact key", () => {
    const list = bookingServiceList([
      bookingService({
        status: "CONFIRMED",
        confirmationRef: "HX-4471",
        supplier: serviceSupplier(),
        notes: "Early check-in",
        allowedTransitions: ["CANCELLED"],
      }),
    ]);
    const keys: string[] = [];
    const walk = (value: unknown) => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object")
        for (const [key, child] of Object.entries(value)) {
          keys.push(key);
          walk(child);
        }
    };
    walk(list);
    expect(keys.filter((key) => BOOKING_SERVICE_FORBIDDEN_KEY.test(key))).toEqual([]);
  });
});
