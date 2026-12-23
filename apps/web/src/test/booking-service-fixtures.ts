import {
  bookingServiceListSchema,
  bookingServiceSchema,
  type BookingService,
  type BookingServiceList,
  type BookingServiceStatus,
} from "@ghar/contracts";
import { uid } from "./admin-fixtures";
import { IDS } from "./fixtures";
import { BOOKING_ONE, BOOKING_TEST_TIME } from "./booking-fixtures";
import { SUPPLIER_HOTEL } from "./supplier-fixtures";

export const SERVICE_ONE = uid(0x8401);
export const SERVICE_TWO = uid(0x8402);
export const SERVICE_THREE = uid(0x8403);
export const SERVICE_FOUR = uid(0x8404);

const ACTOR = { employeeId: IDS.employee, name: "Asha Verma" };

/** One BOOK-002 service as the API returns it: no cost, rate, price, tax, payment or contact field. */
export function bookingService(overrides: Partial<BookingService> = {}): BookingService {
  return bookingServiceSchema.parse({
    id: SERVICE_ONE,
    lineNo: 1,
    source: "QUOTATION",
    category: "HOTEL",
    description: "Hotel stay, Goa beach resort",
    quantity: 3,
    status: "PENDING",
    confirmationRef: null,
    supplier: null,
    serviceStart: "2026-12-20",
    serviceEnd: "2026-12-23",
    notes: null,
    version: 1,
    allowedTransitions: ["REQUESTED", "CANCELLED"],
    canEdit: false,
    history: [
      {
        id: uid(0x8411),
        fromStatus: null,
        toStatus: "PENDING",
        confirmationRef: null,
        reason: null,
        actor: ACTOR,
        at: BOOKING_TEST_TIME,
      },
    ],
    updatedAt: BOOKING_TEST_TIME,
    ...overrides,
  });
}

/** A list whose summary is counted from the services it holds. */
export function bookingServiceList(
  services: BookingService[] = [],
  overrides: Partial<Omit<BookingServiceList, "services" | "summary">> = {},
): BookingServiceList {
  const count = (status: BookingServiceStatus) =>
    services.filter((service) => service.status === status).length;
  return bookingServiceListSchema.parse({
    bookingId: BOOKING_ONE,
    services,
    summary: {
      total: services.length,
      open: count("PENDING") + count("REQUESTED"),
      confirmed: count("CONFIRMED"),
      waitlisted: count("WAITLISTED"),
      failed: count("FAILED"),
      cancelled: count("CANCELLED"),
    },
    canAdd: false,
    ...overrides,
  });
}

/** A supplier as a service view carries it: id, name and category only. */
export function serviceSupplier(name = "Sea View Resort") {
  return { supplierId: SUPPLIER_HOTEL, name, category: "HOTEL" as const };
}
