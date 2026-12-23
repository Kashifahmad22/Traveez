/**
 * Views of booking services (BOOK-002-BE, D-090). Operational content only: no cost, rate, price, tax or
 * payment field exists in any view (BOOKING_SERVICE_FORBIDDEN_KEY is scanned in the db suite). The supplier
 * is shown as id, name and category, and only to a caller who may see that supplier under its family's view
 * key; otherwise `supplier` is null. Output is parsed with the strict contract schema on the way out.
 */
import {
  type BookingService,
  type BookingServiceList,
  type BookingServiceStatus,
  BOOKING_SERVICE_TRANSITIONS,
  type BookingStatus,
  bookingServiceListSchema,
  bookingServiceSchema,
} from "@ghar/contracts";
import type {
  bookingServiceHistoryEntrySchema,
  bookingServiceSummarySchema,
} from "@ghar/contracts";
import type { z } from "zod";
import type { Prisma } from "../generated/prisma/client";

type BookingServiceHistoryEntry = z.infer<typeof bookingServiceHistoryEntrySchema>;
type BookingServiceSummary = z.infer<typeof bookingServiceSummarySchema>;

const CLOSED: readonly BookingStatus[] = ["COMPLETED", "CANCELLED"];

/** Everything a service view needs: the row, its supplier (id, name, category) and its history. */
export const BOOKING_SERVICE_INCLUDE = {
  // Scope fields decide the supplier's visibility; the view shows id, name and category only.
  supplier: {
    select: {
      id: true,
      organizationId: true,
      name: true,
      category: true,
      ownerId: true,
      createdById: true,
      departmentId: true,
    },
  },
  events: {
    orderBy: [{ at: "asc" }, { id: "asc" }],
    include: { actor: { select: { id: true, name: true } } },
  },
} satisfies Prisma.BookingServiceInclude;

export type BookingServiceRow = Prisma.BookingServiceGetPayload<{
  include: typeof BOOKING_SERVICE_INCLUDE;
}>;

const iso = (d: Date): string => d.toISOString();
const day = (d: Date | null): string | null => (d === null ? null : d.toISOString().slice(0, 10));

/** Whether a booking in this state accepts service writes (not COMPLETED, not CANCELLED). */
export function bookingOpen(status: BookingStatus): boolean {
  return !CLOSED.includes(status);
}

/**
 * What the caller may do with one service. `allowedTransitions` is empty without operations.edit, on a
 * closed booking or on a CANCELLED service; `canEdit` follows the same rules for PATCH.
 */
export function serviceAffordances(input: {
  canEditOps: boolean;
  bookingStatus: BookingStatus;
  serviceStatus: BookingServiceStatus;
}): { allowedTransitions: BookingServiceStatus[]; canEdit: boolean } {
  const open = bookingOpen(input.bookingStatus) && input.serviceStatus !== "CANCELLED";
  const canEdit = input.canEditOps && open;
  const allowedTransitions = canEdit ? [...BOOKING_SERVICE_TRANSITIONS[input.serviceStatus]] : [];
  return { allowedTransitions, canEdit };
}

/** Counts by status; `open` is PENDING or REQUESTED. */
export function summaryOf(statuses: readonly BookingServiceStatus[]): BookingServiceSummary {
  const count = (s: BookingServiceStatus) => statuses.filter((x) => x === s).length;
  return {
    total: statuses.length,
    open: count("PENDING") + count("REQUESTED"),
    confirmed: count("CONFIRMED"),
    waitlisted: count("WAITLISTED"),
    failed: count("FAILED"),
    cancelled: count("CANCELLED"),
  };
}

export function historyOf(row: BookingServiceRow): BookingServiceHistoryEntry[] {
  return row.events.map((e) => ({
    id: e.id,
    fromStatus: e.fromStatus,
    toStatus: e.toStatus,
    confirmationRef: e.confirmationRef,
    reason: e.reason,
    actor: { employeeId: e.actor.id, name: e.actor.name },
    at: iso(e.at),
  }));
}

export function serviceOf(
  row: BookingServiceRow,
  ctx: {
    supplierVisible: boolean;
    allowedTransitions: BookingServiceStatus[];
    canEdit: boolean;
  },
): BookingService {
  const supplier =
    row.supplier !== null && ctx.supplierVisible
      ? { supplierId: row.supplier.id, name: row.supplier.name, category: row.supplier.category }
      : null;
  return bookingServiceSchema.parse({
    id: row.id,
    lineNo: row.lineNo,
    source: row.source,
    category: row.category,
    description: row.description,
    quantity: row.quantity,
    status: row.status,
    confirmationRef: row.confirmationRef,
    supplier,
    serviceStart: day(row.serviceStart),
    serviceEnd: day(row.serviceEnd),
    notes: row.notes,
    version: row.version,
    allowedTransitions: ctx.allowedTransitions,
    canEdit: ctx.canEdit,
    history: historyOf(row),
    updatedAt: iso(row.updatedAt),
  });
}

export function listOf(
  bookingId: string,
  services: BookingService[],
  canAdd: boolean,
): BookingServiceList {
  return bookingServiceListSchema.parse({
    bookingId,
    services,
    summary: summaryOf(services.map((s) => s.status)),
    canAdd,
  });
}
