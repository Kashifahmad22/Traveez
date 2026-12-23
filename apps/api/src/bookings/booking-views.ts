/**
 * Views of bookings (BOOK-001-BE, D-078). Customer-safe content only. The accepted customer view is the
 * frozen snapshot stored at conversion, parsed with the strict contract schema on the way out. No
 * supplier cost, rate, margin, markup or payment field exists in any view. Commercial fields (selling
 * total, accepted pricing, payment terms) exist only in the COMMERCIAL audience; OPERATIONAL omits them
 * (deny-by-default, chosen by the caller of these functions from the caller's quotation scope).
 */
import {
  type BookingAudience,
  type BookingDetail,
  type BookingHistoryEntry,
  type BookingPaymentStatus,
  type BookingStatus,
  type BookingSummary,
  bookingOperationalAcceptedSchema,
  quotationCustomerViewSchema,
} from "@ghar/contracts";
import type { Prisma } from "../generated/prisma/client";

/** Scope fields of the booking's quotation: they decide the audience (quotations.view record scope). */
export const QUOTATION_SCOPE_SELECT = {
  organizationId: true,
  ownerId: true,
  createdById: true,
  departmentId: true,
} satisfies Prisma.QuotationSelect;

/** Everything a booking view needs: the row, its owner, acceptance recorder, history and archive state. */
export const BOOKING_INCLUDE = {
  owner: { select: { id: true, name: true } },
  acceptanceRecordedBy: { select: { id: true, name: true } },
  enquiry: { select: { archivedAt: true } },
  quotation: { select: QUOTATION_SCOPE_SELECT },
  customer: { select: { archivedAt: true } },
  events: {
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: { actor: { select: { id: true, name: true } } },
  },
} satisfies Prisma.BookingInclude;

export type BookingRow = Prisma.BookingGetPayload<{ include: typeof BOOKING_INCLUDE }>;

const iso = (d: Date): string => d.toISOString();
const day = (d: Date | null): string | null => (d === null ? null : d.toISOString().slice(0, 10));

/** The stored customer view, validated on the way out. */
export function acceptedOf(b: { acceptedView: Prisma.JsonValue }) {
  return quotationCustomerViewSchema.parse(b.acceptedView);
}

/** AC-15 (D-095): `paymentStatus` (status and overdue only) is in every audience's view. */
export function summaryOf(
  b: {
    id: string;
    number: string;
    status: BookingStatus;
    customerId: string;
    enquiryId: string;
    quotationId: string;
    travelStart: Date | null;
    travelEnd: Date | null;
    adults: number;
    children: number;
    infants: number;
    totalPaise: bigint;
    createdAt: Date;
    updatedAt: Date;
    acceptedView: Prisma.JsonValue;
  },
  audience: BookingAudience,
  paymentStatus: BookingPaymentStatus,
): BookingSummary {
  const accepted = acceptedOf(b);
  const base = {
    id: b.id,
    number: b.number,
    status: b.status,
    customerId: b.customerId,
    customerName: accepted.customerName,
    enquiryId: b.enquiryId,
    quotationId: b.quotationId,
    quotationNumber: accepted.number,
    versionNo: accepted.versionNo,
    travelStart: day(b.travelStart),
    travelEnd: day(b.travelEnd),
    travellers: { adults: b.adults, children: b.children, infants: b.infants },
    paymentStatus,
    createdAt: iso(b.createdAt),
    updatedAt: iso(b.updatedAt),
  };
  return audience === "COMMERCIAL"
    ? { audience, ...base, totalPaise: b.totalPaise.toString() }
    : { audience, ...base };
}

export function historyOf(row: BookingRow): BookingHistoryEntry[] {
  return row.events.map((e) => ({
    id: e.id,
    kind: e.kind,
    fromStatus: e.fromStatus,
    toStatus: e.toStatus,
    reason: e.reason,
    changedFields: [...e.changedFields],
    actor: { employeeId: e.actor.id, name: e.actor.name },
    at: iso(e.createdAt),
  }));
}

export function detailOf(
  row: BookingRow,
  ctx: {
    allowedTransitions: BookingStatus[];
    canEdit: boolean;
    audience: BookingAudience;
    paymentStatus: BookingPaymentStatus;
  },
): BookingDetail {
  const rest = {
    version: row.version,
    owner: { employeeId: row.owner.id, name: row.owner.name },
    acceptance: {
      acceptedAt: iso(row.acceptedAt),
      channel: row.acceptanceChannel,
      note: row.acceptanceNote,
      recordedBy: { employeeId: row.acceptanceRecordedBy.id, name: row.acceptanceRecordedBy.name },
      recordedAt: iso(row.acceptanceRecordedAt),
    },
    arrivalDetails: row.arrivalDetails,
    departureDetails: row.departureDetails,
    operationalNotes: row.operationalNotes,
    cancellationReason: row.cancellationReason,
    allowedTransitions: ctx.allowedTransitions,
    canEdit: ctx.canEdit,
    history: historyOf(row),
  };
  const accepted = acceptedOf(row);
  const summary = summaryOf(row, ctx.audience, ctx.paymentStatus);
  if (summary.audience === "COMMERCIAL") return { ...summary, ...rest, accepted };
  // Operational: the frozen view without its commercial parts (absent, not null), validated strictly.
  const operational = bookingOperationalAcceptedSchema.parse(
    Object.fromEntries(
      Object.entries(accepted).filter(([k]) => k !== "pricing" && k !== "paymentTermsText"),
    ),
  );
  return { ...summary, ...rest, accepted: operational };
}
