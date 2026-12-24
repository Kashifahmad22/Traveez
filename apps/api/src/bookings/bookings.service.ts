/**
 * Bookings (BOOK-001-BE, D-078). Conversion records the customer's acceptance of the latest APPROVED
 * version and freezes its customer view under row locks (enquiry, customer, quotation), so concurrent
 * conversions yield exactly one booking. Nothing is re-priced. Every mutation is audited in the same
 * transaction; the enquiry moves to WON and a PROSPECT customer to ACTIVE on conversion.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type BookingAudience,
  type BookingDetail,
  type BookingListQuery,
  type BookingListResult,
  type BookingStatus,
  type ChangeBookingStatusRequest,
  type CreateBookingRequest,
  type UpdateBookingRequest,
  BOOKING_TRANSITIONS,
  canTransitionBooking,
  isQuotationExpired,
} from "@ghar/contracts";
import { ActivityWriter } from "../activity/activity-writer";
import { AuditService } from "../audit/audit.service";
import { type Principal } from "../access/access-core";
import { VersionConflictException } from "../access/exceptions";
import { CustomerAccessService } from "../customers/customer-access.service";
import { FUTURE_SKEW_MS, type CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import { EnquiryAccessService } from "../enquiries/enquiry-access.service";
import { kolkataToday, kolkataYear, lockQuotation } from "../quotations/quotation-lock";
import { loadBookingPaymentStatuses, statusOf } from "../payments/payment-status";
import { QuotationAccessService } from "../quotations/quotation-access.service";
import {
  customerViewOf,
  QUOTATION_CORE_INCLUDE,
  QUOTATION_LINES_ORDER,
  type VersionRow,
} from "../quotations/quotation-views";
import { toJsonInput } from "../quotations/quotation-json";
import type { Prisma } from "../generated/prisma/client";
import { ReminderSyncService } from "../reminders/reminder-sync.service";
import { createQuotationServices } from "../booking-services/quotation-services";
import { BookingAccessService } from "./booking-access.service";
import {
  allocateBookingSeq,
  bookingNumber,
  bookingRule,
  isBookingUniqueViolation,
  isVersionUniqueViolation,
  lockBooking,
  lockEnquiryChain,
} from "./booking-lock";
import {
  BOOKING_INCLUDE,
  type BookingRow,
  detailOf,
  QUOTATION_SCOPE_SELECT,
  summaryOf,
} from "./booking-views";

const CLOSED: readonly BookingStatus[] = ["COMPLETED", "CANCELLED"];
const EDITABLE_FIELDS = ["arrivalDetails", "departureDetails", "operationalNotes"] as const;

const floorToMinute = (ms: number): number => Math.floor(ms / 60_000) * 60_000;

/** Calendar date (YYYY-MM-DD) of a stored date. */
const day = (d: Date | null): string | null => (d === null ? null : d.toISOString().slice(0, 10));

@Injectable()
export class BookingsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BookingAccessService) private readonly access: BookingAccessService,
    @Inject(QuotationAccessService) private readonly quotations: QuotationAccessService,
    @Inject(EnquiryAccessService) private readonly enquiries: EnquiryAccessService,
    @Inject(CustomerAccessService) private readonly customers: CustomerAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ActivityWriter) private readonly activity: ActivityWriter,
    @Inject(ReminderSyncService) private readonly reminders: ReminderSyncService,
  ) {}

  // ---- reads -------------------------------------------------------------------------------------

  async list(p: Principal, q: BookingListQuery): Promise<BookingListResult> {
    const where: Prisma.BookingWhereInput = {
      AND: [
        await this.access.listWhere(p, "bookings.view"),
        await this.access.enquiryOrFinanceWhere(
          p,
          await this.enquiries.listWhere(p, "enquiries.view"),
        ),
        {
          ...(q.status !== undefined ? { status: q.status } : {}),
          ...(q.enquiryId !== undefined ? { enquiryId: q.enquiryId } : {}),
          ...(q.quotationId !== undefined ? { quotationId: q.quotationId } : {}),
        },
      ],
    };
    // One snapshot: the page, its count and its payment statuses (batch queries, no N+1; AC-15).
    const { total, rows, statuses } = await this.prisma.$transaction(async (tx) => {
      const count = await tx.booking.count({ where });
      const page = await tx.booking.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { quotation: { select: QUOTATION_SCOPE_SELECT } },
      });
      const paid = await loadBookingPaymentStatuses(
        tx,
        p.organizationId,
        page,
        kolkataToday(new Date()),
      );
      return { total: count, rows: page, statuses: paid };
    });
    return {
      items: rows.map((r) =>
        summaryOf(r, this.audienceOf(p, r.quotation), statusOf(statuses, r.id)),
      ),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async get(p: Principal, id: string): Promise<BookingDetail> {
    const row = await this.access.loadScoped(p, "bookings.view", id);
    return this.toDetail(p, row);
  }

  // ---- conversion --------------------------------------------------------------------------------

  async create(p: Principal, b: CreateBookingRequest, meta: CrmMeta): Promise<BookingDetail> {
    const q = await this.quotations.loadScoped(p, "quotations.view", b.quotationId);
    if (!(await this.quotations.canAccess(p, "bookings.create", q))) throw new NotFoundException();
    const customer = await this.prisma.customer.findFirst({
      where: { id: q.customerId, organizationId: p.organizationId },
    });
    if (!customer || !(await this.customers.canAccess(p, "customers.view", customer))) {
      throw new NotFoundException();
    }
    const probe = await this.prisma.quotationVersion.findFirst({
      where: { quotationId: q.id, organizationId: p.organizationId, versionNo: b.versionNo },
      select: { id: true },
    });
    if (!probe) throw new NotFoundException();

    const id = await this.prisma
      .$transaction(async (tx) => this.convert(tx, p, q.id, probe.id, b, meta))
      .catch((e: unknown) => {
        if (isBookingUniqueViolation(e)) {
          // Race backstop: the locks serialise conversions, so this only maps a lost race to 422.
          throw isVersionUniqueViolation(e)
            ? bookingRule("already_converted", "This version is already converted to a booking")
            : bookingRule("quotation_has_booking", "The quotation already has a live booking");
        }
        throw e;
      });
    const row = await this.prisma.booking.findFirstOrThrow({
      where: { id, organizationId: p.organizationId },
      include: BOOKING_INCLUDE,
    });
    return this.toDetail(p, row);
  }

  private async convert(
    tx: Tx,
    p: Principal,
    quotationId: string,
    versionId: string,
    b: CreateBookingRequest,
    meta: CrmMeta,
  ): Promise<string> {
    const org = p.organizationId;
    const now = new Date();
    // Locks in chain order: enquiry FOR UPDATE, customer FOR UPDATE, then the quotation.
    const pre = await tx.quotation.findFirstOrThrow({
      where: { id: quotationId, organizationId: org },
      select: { enquiryId: true, customerId: true },
    });
    const chain = await lockEnquiryChain(tx, org, pre.enquiryId, pre.customerId, "UPDATE");
    if (chain.archived) {
      throw bookingRule(
        "enquiry_archived",
        "Restore the enquiry and its customer before converting",
      );
    }
    await lockQuotation(tx, org, quotationId);
    const q = await tx.quotation.findFirstOrThrow({
      where: { id: quotationId, organizationId: org },
      include: QUOTATION_CORE_INCLUDE,
    });
    const v: VersionRow = await tx.quotationVersion.findFirstOrThrow({
      where: { id: versionId, organizationId: org },
      include: { lines: { orderBy: QUOTATION_LINES_ORDER } },
    });

    if (v.state !== "APPROVED") {
      throw bookingRule("version_not_approved", "Only an approved version can be converted");
    }
    const newest = await tx.quotationVersion.findFirst({
      where: { quotationId, organizationId: org, state: "APPROVED" },
      orderBy: { versionNo: "desc" },
      select: { versionNo: true },
    });
    if (!newest || newest.versionNo !== v.versionNo) {
      throw bookingRule("not_latest_approved", "Only the latest approved version can be converted");
    }
    const validUntil = day(v.validUntil);
    if (isQuotationExpired(validUntil, kolkataToday(now))) {
      throw bookingRule("quotation_expired", "This quotation has expired; revise it first");
    }
    const acceptedAt = new Date(b.acceptance.acceptedAt);
    if (acceptedAt.getTime() > now.getTime() + FUTURE_SKEW_MS) {
      throw bookingRule("acceptance_in_future", "The acceptance time cannot be in the future");
    }
    // Minute precision: the acceptance form records minutes, so the minute of the approval itself counts.
    const approvedAt = v.decidedAt ?? v.finalizedAt;
    if (approvedAt !== null && acceptedAt.getTime() < floorToMinute(approvedAt.getTime())) {
      throw bookingRule("acceptance_before_approval", "The acceptance predates the approval");
    }
    const existing = await tx.booking.findFirst({
      where: { quotationVersionId: v.id, organizationId: org },
      select: { id: true },
    });
    if (existing) throw bookingRule("already_converted", "This version is already converted");
    const live = await tx.booking.findFirst({
      where: { quotationId, organizationId: org, status: { not: "CANCELLED" } },
      select: { id: true },
    });
    if (live)
      throw bookingRule("quotation_has_booking", "The quotation already has a live booking");

    // The customer view of the version, from the stored snapshots only (nothing is re-priced).
    const view = customerViewOf(q, v);
    const seq = await allocateBookingSeq(tx, org);
    const booking = await tx.booking.create({
      data: {
        organizationId: org,
        number: bookingNumber(kolkataYear(now), seq),
        status: "PENDING_CONFIRMATION",
        customerId: q.customerId,
        enquiryId: q.enquiryId,
        quotationId: q.id,
        quotationVersionId: v.id,
        ownerId: q.ownerId,
        createdById: p.employeeId,
        departmentId: q.departmentId,
        travelStart: view.itinerary.travelStart ? new Date(view.itinerary.travelStart) : null,
        travelEnd: view.itinerary.travelEnd ? new Date(view.itinerary.travelEnd) : null,
        adults: view.itinerary.adults,
        children: view.itinerary.childAges.length,
        infants: view.itinerary.infants,
        totalPaise: BigInt(view.pricing.totals.grandTotalPaise),
        acceptedView: toJsonInput(view),
        acceptedAt,
        acceptanceChannel: b.acceptance.channel,
        acceptanceNote: b.acceptance.note ?? null,
        acceptanceRecordedById: p.employeeId,
        acceptanceRecordedAt: now,
        version: 1,
      },
    });
    await tx.bookingEvent.create({
      data: {
        organizationId: org,
        bookingId: booking.id,
        kind: "CREATED",
        toStatus: "PENDING_CONFIRMATION",
        actorId: p.employeeId,
      },
    });
    // BOOK-002 (D-090): one PENDING service per supplier line of the accepted version, in the same transaction.
    await createQuotationServices(tx, org, booking.id, p.employeeId, v.lines);

    // Enquiry → WON from any state, LOST included (D-078: an explicitly accepted quotation wins the
    // enquiry). Audited with the previous state and the conversion that caused it, and on the timeline.
    const enquiry = await tx.enquiry.findFirstOrThrow({
      where: { id: q.enquiryId, organizationId: org },
      select: { status: true, lostReason: true },
    });
    if (enquiry.status !== "WON") {
      await tx.enquiry.update({
        where: { id: q.enquiryId },
        data: { status: "WON", lostReason: null, version: { increment: 1 } },
      });
      await this.audit.record(tx, {
        organizationId: org,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "ENQUIRY_STATUS_CHANGED",
        entityType: "Enquiry",
        entityId: q.enquiryId,
        before: {
          status: enquiry.status,
          lostReason: enquiry.lostReason,
        } as Prisma.InputJsonObject,
        after: {
          status: "WON",
          changedFields: enquiry.lostReason === null ? ["status"] : ["status", "lostReason"],
          via: "BOOKING_CONVERSION",
          bookingId: booking.id,
          quotationId: q.id,
          versionNo: v.versionNo,
        } as Prisma.InputJsonObject,
      });
      await this.activity.record(tx, {
        organizationId: org,
        customerId: q.customerId,
        enquiryId: q.enquiryId,
        actorId: p.employeeId,
        type: "enquiry.status_changed",
        payload: { enquiryId: q.enquiryId, from: enquiry.status, to: "WON", lostReason: null },
      });
    }

    // PROSPECT → ACTIVE (lifecycle column only; the customer row is already locked above).
    const lifecycle = await tx.customer.updateMany({
      where: { id: q.customerId, organizationId: org, lifecycle: "PROSPECT" },
      data: { lifecycle: "ACTIVE" },
    });

    await this.audit.record(tx, {
      organizationId: org,
      actorUserId: p.userId,
      actorIp: meta.ip,
      requestId: meta.requestId,
      action: "BOOKING_CREATED",
      entityType: "Booking",
      entityId: booking.id,
      after: {
        bookingId: booking.id,
        number: booking.number,
        quotationId: q.id,
        versionNo: v.versionNo,
        channel: b.acceptance.channel,
        customerLifecycleChanged: lifecycle.count === 1,
        enquiryPreviousStatus: enquiry.status,
      } as Prisma.InputJsonObject,
    });
    return booking.id;
  }

  // ---- edits -------------------------------------------------------------------------------------

  async update(
    p: Principal,
    id: string,
    b: UpdateBookingRequest,
    meta: CrmMeta,
  ): Promise<BookingDetail> {
    const cur = await this.access.loadScoped(p, "bookings.edit", id);
    await this.prisma.$transaction(async (tx) => {
      const chain = await lockEnquiryChain(
        tx,
        p.organizationId,
        cur.enquiryId,
        cur.customerId,
        "SHARE",
      );
      if (chain.archived) {
        throw bookingRule(
          "enquiry_archived",
          "Restore the enquiry and its customer before changing it",
        );
      }
      const lock = await lockBooking(tx, p.organizationId, id);
      if (CLOSED.includes(lock.status)) {
        throw bookingRule("booking_closed", "A completed or cancelled booking cannot be changed");
      }
      if (lock.version !== b.expectedVersion)
        throw new VersionConflictException(String(lock.version));

      const changedFields = EDITABLE_FIELDS.filter((f) => b[f] !== undefined && b[f] !== lock[f]);
      if (changedFields.length === 0) return;
      const data = Object.fromEntries(
        changedFields.map((f) => [f, b[f] ?? null]),
      ) as Prisma.BookingUncheckedUpdateManyInput;
      data.version = { increment: 1 };
      const res = await tx.booking.updateMany({
        where: { id, organizationId: p.organizationId, version: b.expectedVersion },
        data,
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      await tx.bookingEvent.create({
        data: {
          organizationId: p.organizationId,
          bookingId: id,
          kind: "DETAILS_UPDATED",
          changedFields: [...changedFields],
          actorId: p.employeeId,
        },
      });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "BOOKING_UPDATED",
        entityType: "Booking",
        entityId: id,
        after: { changedFields: [...changedFields] } as Prisma.InputJsonObject,
      });
    });
    return this.reload(p, id);
  }

  async changeStatus(
    p: Principal,
    id: string,
    b: ChangeBookingStatusRequest,
    meta: CrmMeta,
  ): Promise<BookingDetail> {
    const cur = await this.access.loadScoped(p, "bookings.edit", id);
    await this.prisma.$transaction(async (tx) => {
      const chain = await lockEnquiryChain(
        tx,
        p.organizationId,
        cur.enquiryId,
        cur.customerId,
        "SHARE",
      );
      if (chain.archived) {
        throw bookingRule(
          "enquiry_archived",
          "Restore the enquiry and its customer before changing it",
        );
      }
      const lock = await lockBooking(tx, p.organizationId, id);
      if (lock.version !== b.expectedVersion)
        throw new VersionConflictException(String(lock.version));
      if (!canTransitionBooking(lock.status, b.to)) {
        throw bookingRule(
          "invalid_transition",
          `A booking cannot move from ${lock.status} to ${b.to}`,
        );
      }
      const reason = b.to === "CANCELLED" ? (b.reason ?? null) : null;
      const res = await tx.booking.updateMany({
        where: { id, organizationId: p.organizationId, version: b.expectedVersion },
        data: {
          status: b.to,
          cancellationReason: reason,
          version: { increment: 1 },
        },
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      await tx.bookingEvent.create({
        data: {
          organizationId: p.organizationId,
          bookingId: id,
          kind: "STATUS_CHANGED",
          fromStatus: lock.status,
          toStatus: b.to,
          reason,
          actorId: p.employeeId,
        },
      });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "BOOKING_STATUS_CHANGED",
        entityType: "Booking",
        entityId: id,
        after: { from: lock.status, to: b.to } as Prisma.InputJsonObject,
      });
      await this.reminders.syncBooking(tx, p.organizationId, id, kolkataToday(new Date()));
    });
    return this.reload(p, id);
  }

  // ---- helpers -----------------------------------------------------------------------------------

  private async reload(p: Principal, id: string): Promise<BookingDetail> {
    const row = await this.prisma.booking.findFirstOrThrow({
      where: { id, organizationId: p.organizationId },
      include: BOOKING_INCLUDE,
    });
    return this.toDetail(p, row);
  }

  /** Actions the caller may take now: bookings.edit record scope, enquiry and customer not archived. */
  private async toDetail(p: Principal, row: BookingRow): Promise<BookingDetail> {
    const editable =
      (await this.access.canAccess(p, "bookings.edit", row)) &&
      row.enquiry.archivedAt === null &&
      row.customer.archivedAt === null;
    const allowedTransitions = editable ? [...BOOKING_TRANSITIONS[row.status]] : [];
    const statuses = await loadBookingPaymentStatuses(
      this.prisma,
      p.organizationId,
      [row],
      kolkataToday(new Date()),
    );
    return detailOf(row, {
      allowedTransitions,
      canEdit: editable && !CLOSED.includes(row.status),
      audience: this.audienceOf(p, row.quotation),
      paymentStatus: statusOf(statuses, row.id),
    });
  }

  /**
   * Commercial fields are deny-by-default (D-078 review): COMMERCIAL only when the caller sees the
   * booking's quotation under quotations.view record scope (booking routes already require the enquiry).
   * Booking access alone (hotel, transport, operations staff) gives OPERATIONAL, whatever sensitive keys.
   */
  private audienceOf(
    p: Principal,
    quotation: {
      organizationId: string;
      ownerId: string;
      createdById: string;
      departmentId: string | null;
    },
  ): BookingAudience {
    return this.quotations.canAccess(p, "quotations.view", quotation)
      ? "COMMERCIAL"
      : "OPERATIONAL";
  }
}
