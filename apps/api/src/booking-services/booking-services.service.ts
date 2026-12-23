/**
 * Booking services (BOOK-002-BE, D-090): supplier confirmations of a booking. Every route first loads the
 * booking under bookings.view record scope and enquiry visibility (missing, foreign or out-of-scope → 404),
 * then the service must belong to that booking (the same 404). Writes lock the booking FOR UPDATE, which
 * serialises every service change of the booking (line numbers, versions, moves). Closed bookings
 * (COMPLETED, CANCELLED) refuse writes; a CANCELLED service refuses edits and moves. Each move is kept as an
 * append-only event, and each write is audited in the same transaction.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type BookingService,
  type BookingServiceCategory,
  type BookingServiceList,
  type BookingServiceStatus,
  type BookingStatus,
  type ChangeBookingServiceStatusRequest,
  type CreateBookingServiceRequest,
  type PermissionKey,
  type UpdateBookingServiceRequest,
  bookingServiceCategoryFamily,
  canMoveBookingService,
  supplierFamilyOf,
} from "@ghar/contracts";
import type { BOOKING_SERVICE_BUSINESS_RULE_CODES } from "@ghar/contracts";
import { can, hasSensitive, type Principal } from "../access/access-core";
import {
  BusinessRuleException,
  InvalidInputException,
  VersionConflictException,
} from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import { type CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { BookingAccessService } from "../bookings/booking-access.service";
import { lockBooking } from "../bookings/booking-lock";
import { familyKey, SupplierAccessService } from "../suppliers/supplier-access.service";
import {
  bookingOpen,
  BOOKING_SERVICE_INCLUDE,
  type BookingServiceRow,
  listOf,
  serviceAffordances,
  serviceOf,
} from "./booking-service-views";

const BOOKING_VIEW: PermissionKey = "bookings.view";

type BookingServiceBusinessRuleCode = (typeof BOOKING_SERVICE_BUSINESS_RULE_CODES)[number];

/** A 422 BUSINESS_RULE_VIOLATION with one field error (empty path). Codes come from the contract. */
function serviceRule(code: BookingServiceBusinessRuleCode, message: string): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

/** Writes need an open booking (not COMPLETED, not CANCELLED). */
function assertOpen(status: BookingStatus): void {
  if (!bookingOpen(status)) {
    throw serviceRule(
      "booking_closed",
      "A completed or cancelled booking cannot change its services",
    );
  }
}

/** The supplier is not usable for this service: missing, archived, foreign or outside the caller's view. */
const supplierNotAvailable = (): BusinessRuleException =>
  serviceRule("supplier_not_available", "This supplier is not available to this service");

/** Calendar date (YYYY-MM-DD) of a stored date. */
const day = (d: Date | null): string | null => (d === null ? null : d.toISOString().slice(0, 10));

@Injectable()
export class BookingServicesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BookingAccessService) private readonly bookingAccess: BookingAccessService,
    @Inject(SupplierAccessService) private readonly suppliers: SupplierAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // ---- reads -------------------------------------------------------------------------------------

  async list(p: Principal, bookingId: string): Promise<BookingServiceList> {
    const b = await this.bookingAccess.loadScoped(p, "bookings.view", bookingId);
    const rows = await this.prisma.bookingService.findMany({
      where: { bookingId: b.id, organizationId: p.organizationId },
      orderBy: { lineNo: "asc" },
      include: BOOKING_SERVICE_INCLUDE,
    });
    const services = await Promise.all(rows.map((r) => this.viewOf(p, b.status, r)));
    return listOf(b.id, services, can(p, "operations.create") && bookingOpen(b.status));
  }

  // ---- writes ------------------------------------------------------------------------------------

  /** A manual service: the next free line number, PENDING, with its creation event. */
  async add(
    p: Principal,
    bookingId: string,
    b: CreateBookingServiceRequest,
    meta: CrmMeta,
  ): Promise<BookingService> {
    const cur = await this.bookingAccess.loadScoped(p, BOOKING_VIEW, bookingId);
    const serviceId = await this.prisma.$transaction(async (tx) => {
      const lock = await lockBooking(tx, p.organizationId, cur.id);
      assertOpen(lock.status);
      const max = await tx.bookingService.aggregate({
        where: { bookingId: cur.id, organizationId: p.organizationId },
        _max: { lineNo: true },
      });
      const lineNo = (max._max.lineNo ?? 0) + 1;
      const svc = await tx.bookingService.create({
        data: {
          organizationId: p.organizationId,
          bookingId: cur.id,
          lineNo,
          source: "MANUAL",
          category: b.category,
          description: b.description,
          quantity: b.quantity,
          status: "PENDING",
          version: 1,
        },
        select: { id: true },
      });
      await tx.bookingServiceEvent.create({
        data: {
          organizationId: p.organizationId,
          serviceId: svc.id,
          fromStatus: null,
          toStatus: "PENDING",
          actorId: p.employeeId,
        },
      });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "BOOKING_SERVICE_ADDED",
        entityType: "BookingService",
        entityId: svc.id,
        after: {
          bookingId: cur.id,
          lineNo,
          source: "MANUAL",
          category: b.category,
        } as Prisma.InputJsonObject,
      });
      return svc.id;
    });
    return this.reload(p, cur.id, serviceId);
  }

  /** Supplier, service dates and notes. Nothing else changes here (moves use changeStatus). */
  async update(
    p: Principal,
    bookingId: string,
    serviceId: string,
    b: UpdateBookingServiceRequest,
    meta: CrmMeta,
  ): Promise<BookingService> {
    const cur = await this.bookingAccess.loadScoped(p, BOOKING_VIEW, bookingId);
    await this.prisma.$transaction(async (tx) => {
      const lock = await lockBooking(tx, p.organizationId, cur.id);
      assertOpen(lock.status);
      const svc = await this.ownServiceOrThrow(tx, p.organizationId, cur.id, serviceId);
      if (svc.version !== b.expectedVersion)
        throw new VersionConflictException(String(svc.version));
      if (svc.status === "CANCELLED") {
        throw serviceRule("service_cancelled", "A cancelled service cannot be edited");
      }

      const changedFields: string[] = [];
      if (b.supplierId !== undefined && b.supplierId !== svc.supplierId) {
        changedFields.push("supplierId");
      }
      if (b.serviceStart !== undefined && b.serviceStart !== day(svc.serviceStart)) {
        changedFields.push("serviceStart");
      }
      if (b.serviceEnd !== undefined && b.serviceEnd !== day(svc.serviceEnd)) {
        changedFields.push("serviceEnd");
      }
      if (b.notes !== undefined && b.notes !== svc.notes) changedFields.push("notes");
      if (changedFields.length === 0) return;

      const start = b.serviceStart !== undefined ? b.serviceStart : day(svc.serviceStart);
      const end = b.serviceEnd !== undefined ? b.serviceEnd : day(svc.serviceEnd);
      if (start !== null && end !== null && end < start) {
        throw new InvalidInputException([
          { path: "serviceEnd", code: "invalid_dates", message: "Ends before it starts" },
        ]);
      }
      if (
        b.supplierId !== undefined &&
        b.supplierId !== null &&
        changedFields.includes("supplierId")
      ) {
        await this.assertSupplier(tx, p, svc.category, b.supplierId);
      }

      const data: Prisma.BookingServiceUncheckedUpdateManyInput = { version: { increment: 1 } };
      if (changedFields.includes("supplierId")) data.supplierId = b.supplierId ?? null;
      if (changedFields.includes("serviceStart")) {
        data.serviceStart = b.serviceStart ? new Date(b.serviceStart) : null;
      }
      if (changedFields.includes("serviceEnd")) {
        data.serviceEnd = b.serviceEnd ? new Date(b.serviceEnd) : null;
      }
      if (changedFields.includes("notes")) data.notes = b.notes ?? null;

      const res = await tx.bookingService.updateMany({
        where: { id: serviceId, organizationId: p.organizationId, version: b.expectedVersion },
        data,
      });
      if (res.count === 0) throw new VersionConflictException(String(svc.version));
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "BOOKING_SERVICE_UPDATED",
        entityType: "BookingService",
        entityId: serviceId,
        after: { changedFields } as Prisma.InputJsonObject,
      });
    });
    return this.reload(p, cur.id, serviceId);
  }

  /** One status move along BOOKING_SERVICE_TRANSITIONS, with its history row and audit row. */
  async changeStatus(
    p: Principal,
    bookingId: string,
    serviceId: string,
    b: ChangeBookingServiceStatusRequest,
    meta: CrmMeta,
  ): Promise<BookingService> {
    const cur = await this.bookingAccess.loadScoped(p, BOOKING_VIEW, bookingId);
    await this.prisma.$transaction(async (tx) => {
      const lock = await lockBooking(tx, p.organizationId, cur.id);
      assertOpen(lock.status);
      const svc = await this.ownServiceOrThrow(tx, p.organizationId, cur.id, serviceId);
      if (svc.version !== b.expectedVersion)
        throw new VersionConflictException(String(svc.version));
      if (svc.status === "CANCELLED") {
        throw serviceRule("service_cancelled", "A cancelled service cannot change status");
      }
      if (!canMoveBookingService(svc.status, b.status)) {
        throw serviceRule(
          "invalid_transition",
          `A booking service cannot move from ${svc.status} to ${b.status}`,
        );
      }
      // The reference of the latest confirmation: set by CONFIRMED, otherwise kept as it is.
      const confirmationRef =
        b.status === "CONFIRMED" ? (b.confirmationRef ?? null) : svc.confirmationRef;
      const res = await tx.bookingService.updateMany({
        where: { id: serviceId, organizationId: p.organizationId, version: b.expectedVersion },
        data: { status: b.status, confirmationRef, version: { increment: 1 } },
      });
      if (res.count === 0) throw new VersionConflictException(String(svc.version));
      await tx.bookingServiceEvent.create({
        data: {
          organizationId: p.organizationId,
          serviceId,
          fromStatus: svc.status,
          toStatus: b.status,
          confirmationRef,
          reason: b.reason ?? null,
          actorId: p.employeeId,
        },
      });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "BOOKING_SERVICE_STATUS_CHANGED",
        entityType: "BookingService",
        entityId: serviceId,
        after: {
          from: svc.status,
          to: b.status,
          confirmationRef,
        } as Prisma.InputJsonObject,
      });
    });
    return this.reload(p, cur.id, serviceId);
  }

  // ---- helpers -----------------------------------------------------------------------------------

  /**
   * The supplier must be active, in the organisation, in the family that serves the category and visible to
   * the caller under that family's view key. Missing, archived, foreign and invisible suppliers answer the same
   * 422 `supplier_not_available`; a supplier of the wrong family answers `supplier_category_mismatch`.
   */
  private async assertSupplier(
    tx: Tx,
    p: Principal,
    category: BookingServiceCategory,
    supplierId: string,
  ): Promise<void> {
    const family = bookingServiceCategoryFamily(category);
    const s = await tx.supplier.findFirst({
      where: { id: supplierId, organizationId: p.organizationId, archivedAt: null },
    });
    if (!s) throw supplierNotAvailable();
    if (supplierFamilyOf(s.category) !== family) {
      throw serviceRule("supplier_category_mismatch", "This supplier does not serve this service");
    }
    if (!(await this.suppliers.canAccess(p, family, familyKey(family, "view"), s))) {
      throw supplierNotAvailable();
    }
  }

  /** A service of this booking under the booking lock; anything else answers the same 404. */
  private async ownServiceOrThrow(
    tx: Tx,
    organizationId: string,
    bookingId: string,
    serviceId: string,
  ) {
    const row = await tx.bookingService.findFirst({
      where: { id: serviceId, bookingId, organizationId },
    });
    if (!row) throw new NotFoundException();
    return row;
  }

  private async reload(
    p: Principal,
    bookingId: string,
    serviceId: string,
  ): Promise<BookingService> {
    const row = await this.prisma.bookingService.findFirstOrThrow({
      where: { id: serviceId, bookingId, organizationId: p.organizationId },
      include: BOOKING_SERVICE_INCLUDE,
    });
    const booking = await this.prisma.booking.findFirstOrThrow({
      where: { id: bookingId, organizationId: p.organizationId },
      select: { status: true },
    });
    return this.viewOf(p, booking.status, row);
  }

  /**
   * One service as the caller may see it. The supplier shows under the view key of the service's family (record
   * scope), or to a caller holding sensitive.supplier_payments (accounts bill the supplier from the booking page,
   * FIN-008); otherwise `supplier` is null. Setting a supplier (PATCH) still needs the family view key.
   */
  private async viewOf(
    p: Principal,
    bookingStatus: BookingStatus,
    row: BookingServiceRow,
  ): Promise<BookingService> {
    const family = bookingServiceCategoryFamily(row.category);
    const supplierVisible =
      row.supplier !== null &&
      (hasSensitive(p, "sensitive.supplier_payments") ||
        (await this.suppliers.canAccess(p, family, familyKey(family, "view"), row.supplier)));
    const { allowedTransitions, canEdit } = serviceAffordances({
      canEditOps: can(p, "operations.edit"),
      bookingStatus,
      serviceStatus: row.status as BookingServiceStatus,
    });
    return serviceOf(row, { supplierVisible, allowedTransitions, canEdit });
  }
}
