/**
 * Supplier bills and payments (FIN-008-BE, D-091): bills, cancellation, payments (idempotent, append-only) and
 * reversals, plus the list and detail views. Every route: `sensitive.supplier_payments` first (403 naming it),
 * then the bill inside the caller's record scope for the route's key (identical 404 for missing, foreign and
 * out-of-scope). Each mutation runs in one transaction under the bill row lock (the supplier row lock on
 * create) and writes its audit row in the same transaction. Settlement comes from the contract's billSettlement.
 * A booking link needs the booking in the caller's finance.create scope (as customer payments, D-079).
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { z } from "zod";
import {
  type CreateSupplierBillRequest,
  type PermissionKey,
  type RecordSupplierPaymentRequest,
  type SupplierBillDetail,
  billSettlement,
} from "@ghar/contracts";
import type {
  cancelSupplierBillRequestSchema,
  reverseSupplierPaymentRequestSchema,
  supplierBillListQuerySchema,
  supplierBillListResultSchema,
} from "@ghar/contracts";
import { hasSensitive, type Principal } from "../access/access-core";
import { PermissionDeniedException, IdempotencyConflictException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import { type CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { BookingAccessService } from "../bookings/booking-access.service";
import { kolkataToday } from "../quotations/quotation-lock";
import { billInScope, billScopeWhere } from "./supplier-bill-scope";
import {
  isIdempotencyKeyViolation,
  lockBill,
  lockSupplierRow,
  supplierBillRule,
} from "./supplier-bill-lock";
import {
  BILL_INCLUDE,
  type BillRow,
  billSummaryOf,
  supplierBillDetailOf,
} from "./supplier-bill-views";
import { dateOf, normaliseBillNo, paymentRequestHash } from "./supplier-bill-rules";

const SENSITIVE = "sensitive.supplier_payments" as const;

type SupplierBillListQuery = z.output<typeof supplierBillListQuerySchema>;
type CancelSupplierBillRequest = z.output<typeof cancelSupplierBillRequestSchema>;
type ReverseSupplierPaymentRequest = z.output<typeof reverseSupplierPaymentRequestSchema>;
type SupplierBillListResult = z.output<typeof supplierBillListResultSchema>;

/** The booking fields the finance.create scope check needs. */
const BOOKING_SCOPE_SELECT = {
  id: true,
  organizationId: true,
  ownerId: true,
  createdById: true,
  departmentId: true,
  number: true,
} as const;

function assertSensitive(p: Principal): void {
  if (!hasSensitive(p, SENSITIVE)) throw new PermissionDeniedException(SENSITIVE);
}

/** Payments of one bill as settlement inputs (a payment is reversed when it has a reversal row). */
function settlementOf(
  rows: readonly { amountMinor: bigint; tdsMinor: bigint; reversal: { id: string } | null }[],
  amountMinor: bigint,
  cancelled: boolean,
) {
  return billSettlement({
    amountMinor,
    payments: rows.map((r) => ({
      amountMinor: r.amountMinor,
      tdsMinor: r.tdsMinor,
      reversed: r.reversal !== null,
    })),
    cancelled,
  });
}

@Injectable()
export class SupplierBillsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BookingAccessService) private readonly bookings: BookingAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // ---- reads -------------------------------------------------------------------------------------

  /** Bills in the caller's view scope, newest bill date first; status and overdue are settlement-derived. */
  async list(p: Principal, q: SupplierBillListQuery): Promise<SupplierBillListResult> {
    assertSensitive(p);
    const today = kolkataToday(new Date());
    const where: Prisma.SupplierBillWhereInput = {
      AND: [
        billScopeWhere(p, "finance.view"),
        ...(q.supplierId === undefined ? [] : [{ supplierId: q.supplierId }]),
        ...(q.bookingId === undefined ? [] : [{ bookingId: q.bookingId }]),
        ...(q.status === "CANCELLED"
          ? [{ cancelledAt: { not: null } }]
          : q.status === undefined
            ? []
            : [{ cancelledAt: null }]),
      ],
    };
    const orderBy: Prisma.SupplierBillOrderByWithRelationInput[] = [
      { billDate: "desc" },
      { createdAt: "desc" },
      { id: "desc" },
    ];
    const page = q.page;
    const pageSize = q.pageSize;

    // Without a settlement-derived filter the page is cut in the database.
    if (q.status === undefined && q.overdue === undefined) {
      const [total, rows] = await this.prisma.$transaction([
        this.prisma.supplierBill.count({ where }),
        this.prisma.supplierBill.findMany({
          where,
          orderBy,
          include: BILL_INCLUDE,
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);
      return {
        items: rows.map((r) => billSummaryOf(r, today)),
        page,
        pageSize,
        total,
      };
    }

    const rows = await this.prisma.supplierBill.findMany({
      where,
      orderBy,
      include: BILL_INCLUDE,
    });
    const views = rows
      .map((r) => ({ row: r, view: billSummaryOf(r, today) }))
      .filter(
        (x) =>
          (q.status === undefined || x.view.status === q.status) &&
          (q.overdue === undefined || x.view.overdue === q.overdue),
      );
    const start = (page - 1) * pageSize;
    return {
      items: views.slice(start, start + pageSize).map((x) => x.view),
      page,
      pageSize,
      total: views.length,
    };
  }

  /** One bill inside the caller's finance.view scope. */
  async get(p: Principal, id: string): Promise<SupplierBillDetail> {
    assertSensitive(p);
    const row = await this.billFor(p, "finance.view", id);
    return this.detailOf(p, row);
  }

  // ---- writes ------------------------------------------------------------------------------------

  async create(
    p: Principal,
    b: CreateSupplierBillRequest,
    meta: CrmMeta,
  ): Promise<SupplierBillDetail> {
    assertSensitive(p);
    const org = p.organizationId;
    const billNoNormalised = normaliseBillNo(b.billNo);
    const id = await this.prisma.$transaction(async (tx) => {
      // The supplier row lock serialises creates for one supplier, so the duplicate check below is final.
      const supplier = await lockSupplierRow(tx, org, b.supplierId);
      if (!supplier) {
        throw supplierBillRule("supplier_not_found", "The supplier was not found");
      }

      let bookingId: string | null = null;
      if (b.bookingId !== undefined) {
        const booking = await tx.booking.findFirst({
          where: { id: b.bookingId, organizationId: org },
          select: BOOKING_SCOPE_SELECT,
        });
        if (!booking || !(await this.bookings.canAccess(p, "finance.create", booking))) {
          throw new NotFoundException();
        }
        bookingId = booking.id;
      }

      if (b.bookingServiceId !== undefined) {
        // The schema requires a booking with a service; a service of another booking is the identical 404.
        if (bookingId === null) throw new NotFoundException();
        const service = await tx.bookingService.findFirst({
          where: { id: b.bookingServiceId, bookingId, organizationId: org },
          select: { id: true, supplierId: true },
        });
        if (!service) throw new NotFoundException();
        if (service.supplierId !== null && service.supplierId !== b.supplierId) {
          throw supplierBillRule(
            "supplier_mismatch",
            "The booking service is with another supplier",
          );
        }
      }

      const live = await tx.supplierBill.findFirst({
        where: {
          organizationId: org,
          supplierId: b.supplierId,
          billNoNormalised,
          cancelledAt: null,
        },
        select: { id: true },
      });
      if (live) throw supplierBillRule("duplicate_bill", "This supplier already has this bill");

      const creator = await tx.employee.findFirstOrThrow({
        where: { id: p.employeeId, organizationId: org },
        select: { primaryDepartmentId: true },
      });
      const created = await tx.supplierBill.create({
        data: {
          organizationId: org,
          supplierId: b.supplierId,
          billNo: b.billNo,
          billNoNormalised,
          billDate: dateOf(b.billDate),
          dueDate: b.dueDate === undefined ? null : dateOf(b.dueDate),
          currency: b.currency,
          amountMinor: BigInt(b.amountMinor),
          gstMinor: b.gstMinor === undefined ? null : BigInt(b.gstMinor),
          itcEligible: b.itcEligible,
          bookingId,
          bookingServiceId: b.bookingServiceId ?? null,
          notes: b.notes ?? null,
          createdById: p.employeeId,
          ownerDepartmentId: creator.primaryDepartmentId,
        },
        select: { id: true },
      });
      await this.audit.record(tx, {
        organizationId: org,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "SUPPLIER_BILL_CREATED",
        entityType: "SupplierBill",
        entityId: created.id,
        after: {
          billNo: b.billNo,
          supplierId: b.supplierId,
          currency: b.currency,
          amountMinor: b.amountMinor,
          gstMinor: b.gstMinor ?? null,
        } as Prisma.InputJsonObject,
      });
      return created.id;
    });
    return this.detailById(p, id);
  }

  /** Cancels a bill with a reason, only while nothing is settled. Cancelled bills never change again. */
  async cancel(
    p: Principal,
    billId: string,
    b: CancelSupplierBillRequest,
    meta: CrmMeta,
  ): Promise<SupplierBillDetail> {
    assertSensitive(p);
    const org = p.organizationId;
    await this.billFor(p, "finance.edit", billId);
    await this.prisma.$transaction(async (tx) => {
      const bill = await lockBill(tx, org, billId);
      if (bill.cancelledAt !== null) {
        throw supplierBillRule("bill_cancelled", "The bill is already cancelled");
      }
      const payments = await this.paymentRows(tx, org, billId);
      if (settlementOf(payments, bill.amountMinor, false).settledMinor > 0n) {
        throw supplierBillRule("bill_has_payments", "A bill with payments cannot be cancelled");
      }
      const res = await tx.supplierBill.updateMany({
        where: { id: billId, organizationId: org, cancelledAt: null },
        data: {
          cancelledAt: new Date(),
          cancellationReason: b.reason,
          cancelledById: p.employeeId,
        },
      });
      if (res.count !== 1) {
        throw supplierBillRule("bill_cancelled", "The bill is already cancelled");
      }
      await this.audit.record(tx, {
        organizationId: org,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "SUPPLIER_BILL_CANCELLED",
        entityType: "SupplierBill",
        entityId: billId,
        reason: b.reason,
      });
    });
    return this.detailById(p, billId);
  }

  /** Records a payment on a bill. `created` is false for an idempotent replay (same key, same body). */
  async recordPayment(
    p: Principal,
    billId: string,
    b: RecordSupplierPaymentRequest,
    meta: CrmMeta,
  ): Promise<{ bill: SupplierBillDetail; created: boolean }> {
    assertSensitive(p);
    await this.billFor(p, "finance.create", billId);
    const hash = paymentRequestHash(billId, b);
    const out = await this.prisma
      .$transaction((tx) => this.payInTx(tx, p, billId, b, hash, meta))
      .catch((e: unknown) => {
        // Two bills racing on one key: the loser is a conflict (same bill is serialised by its lock).
        if (isIdempotencyKeyViolation(e)) throw new IdempotencyConflictException();
        throw e;
      });
    return { bill: await this.detailById(p, billId), created: out.created };
  }

  /** Reverses a payment once, with a reason. Answers the detail of its bill. */
  async reversePayment(
    p: Principal,
    paymentId: string,
    b: ReverseSupplierPaymentRequest,
    meta: CrmMeta,
  ): Promise<SupplierBillDetail> {
    assertSensitive(p);
    const org = p.organizationId;
    const pay = await this.prisma.supplierPayment.findFirst({
      where: { id: paymentId, organizationId: org },
      select: { billId: true },
    });
    if (!pay) throw new NotFoundException();
    await this.billFor(p, "finance.approve", pay.billId);
    await this.prisma.$transaction(async (tx) => {
      await lockBill(tx, org, pay.billId);
      const row = await tx.supplierPayment.findFirst({
        where: { id: paymentId, organizationId: org, billId: pay.billId },
        select: { id: true, reversal: { select: { id: true } } },
      });
      if (!row) throw new NotFoundException();
      if (row.reversal !== null) {
        throw supplierBillRule("already_reversed", "This payment is already reversed");
      }
      await tx.supplierPaymentReversal.create({
        data: {
          organizationId: org,
          paymentId,
          reason: b.reason,
          reversedById: p.employeeId,
        },
      });
      await this.audit.record(tx, {
        organizationId: org,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "SUPPLIER_PAYMENT_REVERSED",
        entityType: "SupplierPayment",
        entityId: paymentId,
        reason: b.reason,
        after: { billId: pay.billId } as Prisma.InputJsonObject,
      });
    });
    return this.detailById(p, pay.billId);
  }

  // ---- transactions ------------------------------------------------------------------------------

  private async payInTx(
    tx: Tx,
    p: Principal,
    billId: string,
    b: RecordSupplierPaymentRequest,
    hash: string,
    meta: CrmMeta,
  ): Promise<{ created: boolean }> {
    const org = p.organizationId;
    const now = new Date();
    const bill = await lockBill(tx, org, billId);

    // A replay is answered before the state checks: the same request returns the stored payment.
    const existing = await tx.supplierPayment.findFirst({
      where: { organizationId: org, idempotencyKey: b.idempotencyKey },
      select: { billId: true, requestHash: true },
    });
    if (existing) {
      if (existing.billId === billId && existing.requestHash === hash) return { created: false };
      throw new IdempotencyConflictException();
    }
    if (bill.cancelledAt !== null) {
      throw supplierBillRule("bill_cancelled", "A cancelled bill takes no payment");
    }
    if (b.paidOn > kolkataToday(now)) {
      throw supplierBillRule("payment_in_future", "The payment date cannot be in the future");
    }
    const inr = bill.currency === "INR";
    if (!inr && b.inrPaise === undefined) {
      throw supplierBillRule("inr_amount_required", "A foreign bill needs the INR paid");
    }
    if (inr && b.inrPaise !== undefined) {
      throw supplierBillRule("inr_amount_not_allowed", "An INR bill takes no INR amount");
    }
    const tds = BigInt(b.tdsMinor);
    if (!inr && tds > 0n) {
      throw supplierBillRule("tds_not_allowed", "TDS is recorded on INR bills only");
    }
    const amount = BigInt(b.amountMinor);
    const payments = await this.paymentRows(tx, org, billId);
    const settled = settlementOf(payments, bill.amountMinor, false);
    if (amount + tds > settled.outstandingMinor) {
      throw supplierBillRule("exceeds_outstanding", "The amount exceeds the outstanding balance");
    }

    const row = await tx.supplierPayment.create({
      data: {
        organizationId: org,
        billId,
        idempotencyKey: b.idempotencyKey,
        amountMinor: amount,
        tdsMinor: tds,
        inrPaise: b.inrPaise === undefined ? null : BigInt(b.inrPaise),
        paidOn: dateOf(b.paidOn),
        method: b.method,
        reference: b.reference,
        notes: b.notes ?? null,
        requestHash: hash,
        recordedById: p.employeeId,
        recordedAt: now,
      },
      select: { id: true },
    });
    await this.audit.record(tx, {
      organizationId: org,
      actorUserId: p.userId,
      actorIp: meta.ip,
      requestId: meta.requestId,
      action: "SUPPLIER_PAYMENT_RECORDED",
      entityType: "SupplierPayment",
      entityId: row.id,
      after: {
        billId,
        amountMinor: b.amountMinor,
        tdsMinor: tds.toString(),
        inrPaise: b.inrPaise ?? null,
        method: b.method,
      } as Prisma.InputJsonObject,
    });
    return { created: true };
  }

  // ---- helpers -----------------------------------------------------------------------------------

  /** Payments of a bill with their reversal, for settlement (read under the bill lock by the callers). */
  private paymentRows(tx: Tx, organizationId: string, billId: string) {
    return tx.supplierPayment.findMany({
      where: { organizationId, billId },
      select: { amountMinor: true, tdsMinor: true, reversal: { select: { id: true } } },
    });
  }

  /** Loads the bill in the organisation and the caller's `key` scope (identical 404 otherwise). */
  private async billFor(p: Principal, key: PermissionKey, id: string): Promise<BillRow> {
    const row = await this.prisma.supplierBill.findFirst({
      where: { id, organizationId: p.organizationId },
      include: BILL_INCLUDE,
    });
    if (!row || !billInScope(p, key, row)) throw new NotFoundException();
    return row;
  }

  private async detailById(p: Principal, id: string): Promise<SupplierBillDetail> {
    const row = await this.prisma.supplierBill.findFirstOrThrow({
      where: { id, organizationId: p.organizationId },
      include: BILL_INCLUDE,
    });
    return this.detailOf(p, row);
  }

  private detailOf(p: Principal, row: BillRow): SupplierBillDetail {
    return supplierBillDetailOf(row, kolkataToday(new Date()), {
      canPay: billInScope(p, "finance.create", row),
      canEdit: billInScope(p, "finance.edit", row),
      canApprove: billInScope(p, "finance.approve", row),
    });
  }
}
