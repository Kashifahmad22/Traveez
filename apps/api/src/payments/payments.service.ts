/**
 * Customer payments (FIN-001-BE, D-079): record, confirm, fail, refund and reversal of payments on a booking,
 * the collection summary, and the receipt PDF. Every route: `sensitive.customer_payments` first (403), then
 * the booking inside the caller's record scope for the route's key (identical 404 for missing, foreign and
 * out-of-scope). No enquiry check: finance staff need not see the enquiry (D-079). Each mutation runs in one
 * transaction under the booking row lock and writes its audit row in the same transaction (ids and codes
 * only, no amounts). Limits and formulas come from ./collection; nothing here reimplements them.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type BookingPayments,
  type ConfirmPaymentRequest,
  type FailPaymentRequest,
  type Payment,
  type PaymentMethod,
  type PaymentReturnRequest,
  type PaymentStatus,
  type PermissionKey,
  type ReceiptSnapshot,
  type RecordPaymentRequest,
  type SetCancellationSettlementRequest,
  type TcsPreview,
  type TcsPreviewQuery,
  receiptSnapshotSchema,
  tcsPreviewSchema,
} from "@ghar/contracts";
import { AuditService } from "../audit/audit.service";
import { hasSensitive, type Principal } from "../access/access-core";
import { PermissionDeniedException, VersionConflictException } from "../access/exceptions";
import { type CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { BookingAccessService } from "../bookings/booking-access.service";
import { lockBooking } from "../bookings/booking-lock";
import { ReminderSyncService } from "../reminders/reminder-sync.service";
import { QuotationPdfRenderer } from "../quotations/quotation-pdf-renderer";
import { kolkataToday, kolkataYear } from "../quotations/quotation-lock";
import { toJsonInput } from "../quotations/quotation-json";
import { collectionOf, recordableOf, refundableOf, type LedgerPayment } from "./collection";
import { type FrozenTcs, tcsColumnsOf, tcsView } from "./tcs";
import { bookingCollectsTcs, receiptTcs } from "./tcs-lookup";
import {
  allocateReceiptSeq,
  isPaymentKeyViolation,
  lockPayment,
  paymentRule,
  receiptNumberOf,
} from "./payment-lock";
import {
  PAYMENT_INCLUDE,
  type PaymentRow,
  type SettlementRow,
  bookingPaymentsOf,
  paymentOf,
  samePaymentRequest,
  sameReturnRequest,
} from "./payment-views";
import {
  RECEIPT_HEADER_TEMPLATE,
  receiptFileName,
  receiptFooter,
  receiptHtml,
} from "./receipt-template";

/** The booking fields a payment route needs: scope fields, the total and the customer. */
const BOOKING_SCOPE_SELECT = {
  id: true,
  organizationId: true,
  ownerId: true,
  createdById: true,
  departmentId: true,
  customerId: true,
  quotationVersionId: true,
  number: true,
  status: true,
  totalPaise: true,
} as const;

type ScopedBooking = Prisma.BookingGetPayload<{ select: typeof BOOKING_SCOPE_SELECT }>;

const SENSITIVE = "sensitive.customer_payments" as const;

/** Calendar date (YYYY-MM-DD) as the UTC midnight Date a DATE column stores. */
const dateOf = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);

/** Audit metadata of a frozen TCS: codes only (no amounts). Empty for a payment without TCS. */
function tcsAudit(tcs: FrozenTcs | null): { tcsStatus?: string; tcsRuleCode?: string | null } {
  if (tcs === null) return {};
  return tcs.status === "COLLECTED"
    ? { tcsStatus: tcs.status, tcsRuleCode: tcs.ruleCode }
    : { tcsStatus: tcs.status, tcsRuleCode: null };
}

function assertSensitive(p: Principal): void {
  if (!hasSensitive(p, SENSITIVE)) throw new PermissionDeniedException(SENSITIVE);
}

/** The ledger rows as the collection formulas read them. */
function ledgerOf(rows: readonly PaymentRow[]): LedgerPayment[] {
  return rows.map((r) => ({
    status: r.status as PaymentStatus,
    amountPaise: r.amountPaise,
    returns: r.returns.map((x) => ({ kind: x.kind, amountPaise: x.amountPaise })),
  }));
}

/**
 * Receipt number and frozen snapshot for a payment becoming RECEIVED. The sequence moves in the caller's
 * transaction (gapless: a rollback gives the number back). The snapshot holds names and amounts only.
 */
async function issueReceipt(
  tx: Tx,
  p: Principal,
  bookingId: string,
  f: {
    amount: bigint;
    method: PaymentMethod;
    reference: string | null;
    recordedById: string;
    receivedOn: string;
    now: Date;
    /** FIN-007: the frozen TCS of a TCS booking; null (no tcs in the snapshot) otherwise. */
    tcs: FrozenTcs | null;
  },
): Promise<{ receiptNumber: string; snapshot: ReceiptSnapshot }> {
  const org = p.organizationId;
  const seq = await allocateReceiptSeq(tx, org);
  const receiptNumber = receiptNumberOf(kolkataYear(f.now), seq);
  const organization = await tx.organization.findFirstOrThrow({
    where: { id: org },
    select: { legalName: true, tradeName: true },
  });
  const booking = await tx.booking.findFirstOrThrow({
    where: { id: bookingId, organizationId: org },
    select: { number: true, customer: { select: { displayName: true } } },
  });
  const recorder = await tx.employee.findFirstOrThrow({
    where: { id: f.recordedById, organizationId: org },
    select: { name: true },
  });
  const snapshot = receiptSnapshotSchema.parse({
    receiptNumber,
    issuedAt: f.now.toISOString(),
    organization: { legalName: organization.legalName, tradeName: organization.tradeName },
    customerName: booking.customer.displayName,
    bookingNumber: booking.number,
    amountPaise: f.amount.toString(),
    method: f.method,
    receivedOn: f.receivedOn,
    reference: f.reference,
    recordedByName: recorder.name,
    ...(f.tcs === null ? {} : { tcs: tcsView(f.tcs) }),
  });
  return { receiptNumber, snapshot };
}

@Injectable()
export class PaymentsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BookingAccessService) private readonly access: BookingAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(QuotationPdfRenderer) private readonly renderer: QuotationPdfRenderer,
    @Inject(ReminderSyncService) private readonly reminders: ReminderSyncService,
  ) {}

  // ---- reads -------------------------------------------------------------------------------------

  /** The ledger and summary of one booking. A sensitive read: audited as PAYMENTS_VIEWED (booking). */
  async listForBooking(p: Principal, bookingId: string, meta: CrmMeta): Promise<BookingPayments> {
    assertSensitive(p);
    const b = await this.bookingFor(p, "finance.view", bookingId);
    const { rows, settlement } = await this.prisma.$transaction(async (tx) => {
      await this.auditRead(tx, p, meta, "PAYMENTS_VIEWED", "Booking", b.id);
      return {
        rows: await this.ledger(tx, p.organizationId, b.id),
        settlement: await this.latestSettlement(tx, p.organizationId, b.id),
      };
    });
    return bookingPaymentsOf(
      b,
      rows,
      await this.rights(p, b),
      settlement,
      await bookingCollectsTcs(this.prisma, p.organizationId, b.quotationVersionId),
    );
  }

  /**
   * Records the cancellation charge of a CANCELLED booking as the next revision (FIN-006, D-094). Under the
   * booking row lock: CANCELLED (422), charge at most the total (422), expectedRevision equal to the latest
   * revision, 0 when none (409). Audited with the revision, charge and reason. Returns the payments view.
   */
  async settleCancellation(
    p: Principal,
    bookingId: string,
    body: SetCancellationSettlementRequest,
    meta: CrmMeta,
  ): Promise<BookingPayments> {
    if (!hasSensitive(p, SENSITIVE)) throw new PermissionDeniedException(SENSITIVE);
    const b = await this.bookingFor(p, "finance.approve", bookingId);
    const org = p.organizationId;
    const charge = BigInt(body.chargePaise);
    await this.prisma.$transaction(async (tx) => {
      const lock = await lockBooking(tx, org, b.id);
      if (lock.status !== "CANCELLED") {
        throw paymentRule(
          "booking_not_cancelled",
          "Only a cancelled booking has a cancellation charge",
        );
      }
      if (charge > b.totalPaise) {
        throw paymentRule(
          "charge_exceeds_total",
          "The cancellation charge exceeds the booking total",
        );
      }
      const latest = await this.latestSettlement(tx, org, b.id);
      const currentRevision = latest?.revision ?? 0;
      if (body.expectedRevision !== currentRevision) {
        throw new VersionConflictException(String(currentRevision));
      }
      const revision = currentRevision + 1;
      await tx.cancellationSettlement.create({
        data: {
          organizationId: org,
          bookingId: b.id,
          revision,
          chargePaise: charge,
          reason: body.reason,
          setById: p.employeeId,
        },
      });
      await this.audit.record(tx, {
        organizationId: org,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "BOOKING_CANCELLATION_SETTLED",
        entityType: "Booking",
        entityId: b.id,
        after: {
          revision,
          chargePaise: charge.toString(),
          reason: body.reason,
        } as Prisma.InputJsonObject,
      });
    });
    const { rows, settlement } = await this.prisma.$transaction(async (tx) => ({
      rows: await this.ledger(tx, org, b.id),
      settlement: await this.latestSettlement(tx, org, b.id),
    }));
    return bookingPaymentsOf(
      b,
      rows,
      await this.rights(p, b),
      settlement,
      await bookingCollectsTcs(this.prisma, org, b.quotationVersionId),
    );
  }

  /**
   * The TCS a receipt of `amountPaise` on `receivedOn` would carry (FIN-007, D-096). The same figures the record or
   * confirm freezes (one computation in ./tcs-lookup); nothing is stored and no audit row is written (a preview of
   * a rule, not a ledger read). Same guards as the other payment routes: finance.create, sensitive key, record scope.
   */
  async tcsPreview(p: Principal, bookingId: string, q: TcsPreviewQuery): Promise<TcsPreview> {
    assertSensitive(p);
    const b = await this.bookingFor(p, "finance.create", bookingId);
    const r = await receiptTcs(
      this.prisma,
      p.organizationId,
      b.quotationVersionId,
      BigInt(q.amountPaise),
      q.receivedOn,
    );
    return tcsPreviewSchema.parse({
      applicable: r.applicable,
      tcs: r.frozen === null ? null : tcsView(r.frozen),
    });
  }

  private async auditRead(
    tx: Tx,
    p: Principal,
    meta: CrmMeta,
    action: "PAYMENTS_VIEWED" | "PAYMENT_RECEIPT_DOWNLOADED",
    entityType: "Booking" | "CustomerPayment",
    entityId: string,
  ): Promise<void> {
    await this.audit.record(tx, {
      organizationId: p.organizationId,
      actorUserId: p.userId,
      actorIp: meta.ip,
      requestId: meta.requestId,
      action,
      entityType,
      entityId,
    });
  }

  /** The receipt PDF, rendered from the frozen snapshot only. RECEIVED payments only (422 otherwise). */
  async receiptPdf(
    p: Principal,
    paymentId: string,
    meta: CrmMeta,
  ): Promise<{ content: Buffer; filename: string }> {
    assertSensitive(p);
    const pay = await this.prisma.customerPayment.findFirst({
      where: { id: paymentId, organizationId: p.organizationId },
      select: { bookingId: true, status: true, receiptSnapshot: true },
    });
    if (!pay) throw new NotFoundException();
    await this.bookingFor(p, "finance.view", pay.bookingId);
    if (pay.status !== "RECEIVED" || pay.receiptSnapshot === null) {
      throw paymentRule("payment_not_received", "Only a received payment has a receipt");
    }
    const snapshot = receiptSnapshotSchema.parse(pay.receiptSnapshot);
    const content = await this.renderer.render({
      html: receiptHtml(snapshot),
      headerTemplate: RECEIPT_HEADER_TEMPLATE,
      footerTemplate: receiptFooter(snapshot),
    });
    // Audited once the PDF exists (a failed render is not a download).
    await this.prisma.$transaction((tx) =>
      this.auditRead(tx, p, meta, "PAYMENT_RECEIPT_DOWNLOADED", "CustomerPayment", paymentId),
    );
    return { content, filename: receiptFileName(snapshot.receiptNumber) };
  }

  // ---- writes ------------------------------------------------------------------------------------

  /** Records a payment (RECEIVED or PENDING) on a booking. `created` is false for an idempotent replay. */
  async record(
    p: Principal,
    bookingId: string,
    body: RecordPaymentRequest,
    meta: CrmMeta,
  ): Promise<{ payment: Payment; created: boolean }> {
    assertSensitive(p);
    const b = await this.bookingFor(p, "finance.create", bookingId);
    const out = await this.prisma
      .$transaction((tx) => this.recordInTx(tx, p, b, body, meta))
      .catch(async (e: unknown) => {
        if (!isPaymentKeyViolation(e)) throw e;
        // Race backstop: the booking lock serialises submits, so this only maps a lost race to the replay.
        return this.replayRecord(p, b, body);
      });
    return { payment: await this.paymentById(p.organizationId, out.id), created: out.created };
  }

  async confirm(
    p: Principal,
    paymentId: string,
    body: ConfirmPaymentRequest,
    meta: CrmMeta,
  ): Promise<Payment> {
    const b = await this.paymentScope(p, "finance.create", paymentId);
    const org = p.organizationId;
    await this.prisma.$transaction(async (tx) => {
      await lockBooking(tx, org, b.id);
      await lockPayment(tx, org, paymentId);
      const pay = await tx.customerPayment.findFirstOrThrow({
        where: { id: paymentId, organizationId: org },
      });
      if (pay.status !== "PENDING") {
        throw paymentRule("payment_not_pending", "Only a pending payment can be confirmed");
      }
      const now = new Date();
      if (body.receivedOn > kolkataToday(now)) {
        throw paymentRule("date_in_future", "The received date cannot be in the future");
      }
      // FIN-007: the TCS is frozen on confirmation, by the rule on the confirmed receivedOn (not the paid date).
      const { frozen: tcs } = await receiptTcs(
        tx,
        org,
        b.quotationVersionId,
        pay.amountPaise,
        body.receivedOn,
      );
      const receipt = await issueReceipt(tx, p, b.id, {
        amount: pay.amountPaise,
        method: pay.method,
        reference: pay.reference,
        recordedById: pay.recordedById,
        receivedOn: body.receivedOn,
        now,
        tcs,
      });
      const res = await tx.customerPayment.updateMany({
        where: { id: paymentId, organizationId: org, status: "PENDING" },
        data: {
          status: "RECEIVED",
          receivedOn: dateOf(body.receivedOn),
          receiptNumber: receipt.receiptNumber,
          receiptSnapshot: toJsonInput(receipt.snapshot),
          confirmedById: p.employeeId,
          confirmedAt: now,
          ...tcsColumnsOf(tcs),
        },
      });
      if (res.count !== 1) {
        throw paymentRule("payment_not_pending", "Only a pending payment can be confirmed");
      }
      await this.audit.record(tx, {
        organizationId: org,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "PAYMENT_CONFIRMED",
        entityType: "CustomerPayment",
        entityId: paymentId,
        after: {
          bookingId: b.id,
          status: "RECEIVED",
          ...tcsAudit(tcs),
        } as Prisma.InputJsonObject,
      });
      await this.reminders.syncBooking(tx, org, b.id, kolkataToday(now));
    });
    return this.paymentById(org, paymentId);
  }

  async fail(
    p: Principal,
    paymentId: string,
    body: FailPaymentRequest,
    meta: CrmMeta,
  ): Promise<Payment> {
    const b = await this.paymentScope(p, "finance.create", paymentId);
    const org = p.organizationId;
    await this.prisma.$transaction(async (tx) => {
      await lockBooking(tx, org, b.id);
      await lockPayment(tx, org, paymentId);
      const pay = await tx.customerPayment.findFirstOrThrow({
        where: { id: paymentId, organizationId: org },
        select: { status: true },
      });
      if (pay.status !== "PENDING") {
        throw paymentRule("payment_not_pending", "Only a pending payment can be failed");
      }
      const res = await tx.customerPayment.updateMany({
        where: { id: paymentId, organizationId: org, status: "PENDING" },
        data: {
          status: "FAILED",
          failedById: p.employeeId,
          failedAt: new Date(),
          failureReason: body.reason,
        },
      });
      if (res.count !== 1) {
        throw paymentRule("payment_not_pending", "Only a pending payment can be failed");
      }
      await this.audit.record(tx, {
        organizationId: org,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "PAYMENT_FAILED",
        entityType: "CustomerPayment",
        entityId: paymentId,
        after: { bookingId: b.id, status: "FAILED" } as Prisma.InputJsonObject,
      });
      await this.reminders.syncBooking(tx, org, b.id, kolkataToday(new Date()));
    });
    return this.paymentById(org, paymentId);
  }

  /** A refund (partial or full) or a reversal (whole payment, before any return) of one RECEIVED payment. */
  async returnPayment(
    p: Principal,
    paymentId: string,
    body: PaymentReturnRequest,
    meta: CrmMeta,
  ): Promise<{ payment: Payment; created: boolean }> {
    const b = await this.paymentScope(p, "finance.approve", paymentId);
    const out = await this.prisma
      .$transaction((tx) => this.returnInTx(tx, p, b, paymentId, body, meta))
      .catch(async (e: unknown) => {
        if (!isPaymentKeyViolation(e)) throw e;
        return this.replayReturn(p, paymentId, body);
      });
    return { payment: await this.paymentById(p.organizationId, paymentId), created: out.created };
  }

  // ---- transactions ------------------------------------------------------------------------------

  private async recordInTx(
    tx: Tx,
    p: Principal,
    b: ScopedBooking,
    body: RecordPaymentRequest,
    meta: CrmMeta,
  ): Promise<{ id: string; created: boolean }> {
    const org = p.organizationId;
    const now = new Date();
    const lock = await lockBooking(tx, org, b.id);
    const existing = await tx.customerPayment.findFirst({
      where: { organizationId: org, idempotencyKey: body.idempotencyKey },
    });
    if (existing) {
      if (samePaymentRequest(existing, body, b.id)) return { id: existing.id, created: false };
      throw paymentRule(
        "idempotency_key_reused",
        "This idempotency key belongs to another payment",
      );
    }
    if (lock.status === "CANCELLED") {
      throw paymentRule("booking_cancelled", "A cancelled booking takes no new payment");
    }
    if (body.paidOn > kolkataToday(now)) {
      throw paymentRule("date_in_future", "The payment date cannot be in the future");
    }
    const amount = BigInt(body.amountPaise);
    const rows = await this.ledger(tx, org, b.id);
    if (amount > recordableOf(b.totalPaise, ledgerOf(rows))) {
      throw paymentRule("exceeds_outstanding", "The amount exceeds the outstanding balance");
    }

    const received = body.status === "RECEIVED";
    // FIN-007: a received payment of a TCS booking freezes its TCS now (the rule on paidOn, the received date).
    const tcs = received
      ? (await receiptTcs(tx, org, b.quotationVersionId, amount, body.paidOn)).frozen
      : null;
    const receipt = received
      ? await issueReceipt(tx, p, b.id, {
          amount,
          method: body.method,
          reference: body.reference ?? null,
          recordedById: p.employeeId,
          receivedOn: body.paidOn,
          now,
          tcs,
        })
      : null;
    const row = await tx.customerPayment.create({
      data: {
        organizationId: org,
        bookingId: b.id,
        customerId: b.customerId,
        idempotencyKey: body.idempotencyKey,
        status: body.status,
        amountPaise: amount,
        method: body.method,
        paidOn: dateOf(body.paidOn),
        receivedOn: received ? dateOf(body.paidOn) : null,
        reference: body.reference ?? null,
        note: body.note ?? null,
        recordedById: p.employeeId,
        recordedAt: now,
        confirmedById: received ? p.employeeId : null,
        confirmedAt: received ? now : null,
        ...(receipt
          ? {
              receiptNumber: receipt.receiptNumber,
              receiptSnapshot: toJsonInput(receipt.snapshot),
            }
          : {}),
        ...tcsColumnsOf(tcs),
      },
      select: { id: true },
    });
    await this.audit.record(tx, {
      organizationId: org,
      actorUserId: p.userId,
      actorIp: meta.ip,
      requestId: meta.requestId,
      action: "PAYMENT_RECORDED",
      entityType: "CustomerPayment",
      entityId: row.id,
      after: {
        bookingId: b.id,
        status: body.status,
        method: body.method,
        ...tcsAudit(tcs),
      } as Prisma.InputJsonObject,
    });
    await this.reminders.syncBooking(tx, org, b.id, kolkataToday(now));
    return { id: row.id, created: true };
  }

  /** Replay of a submit whose insert lost the unique race: the same body returns the stored row. */
  private async replayRecord(
    p: Principal,
    b: ScopedBooking,
    body: RecordPaymentRequest,
  ): Promise<{ id: string; created: boolean }> {
    const existing = await this.prisma.customerPayment.findFirst({
      where: { organizationId: p.organizationId, idempotencyKey: body.idempotencyKey },
    });
    if (existing && samePaymentRequest(existing, body, b.id)) {
      return { id: existing.id, created: false };
    }
    throw paymentRule("idempotency_key_reused", "This idempotency key belongs to another payment");
  }

  private async returnInTx(
    tx: Tx,
    p: Principal,
    b: ScopedBooking,
    paymentId: string,
    body: PaymentReturnRequest,
    meta: CrmMeta,
  ): Promise<{ id: string; created: boolean }> {
    const org = p.organizationId;
    const now = new Date();
    const bookingId = b.id;
    const lock = await lockBooking(tx, org, bookingId);
    await lockPayment(tx, org, paymentId);
    const pay = await tx.customerPayment.findFirstOrThrow({
      where: { id: paymentId, organizationId: org },
      include: { returns: true },
    });
    const existing = await tx.customerPaymentReturn.findFirst({
      where: { organizationId: org, idempotencyKey: body.idempotencyKey },
    });
    if (existing) {
      if (sameReturnRequest(existing, body, paymentId, pay.amountPaise)) {
        return { id: paymentId, created: false };
      }
      throw paymentRule("idempotency_key_reused", "This idempotency key belongs to another return");
    }
    if (pay.status !== "RECEIVED") {
      throw paymentRule("payment_not_received", "Only a received payment can be refunded");
    }
    if (body.kind === "REFUND") {
      if (body.returnedOn > kolkataToday(now)) {
        throw paymentRule("date_in_future", "The refund date cannot be in the future");
      }
      const refundable = refundableOf({
        status: pay.status,
        amountPaise: pay.amountPaise,
        returns: pay.returns.map((r) => ({ kind: r.kind, amountPaise: r.amountPaise })),
      });
      if (BigInt(body.amountPaise) > refundable) {
        throw paymentRule("exceeds_refundable", "The refund exceeds what is refundable");
      }
      // FIN-006 (D-094): once a cancellation charge is set, a refund may not take net received below it.
      const settlement = await this.latestSettlement(tx, org, bookingId);
      if (settlement) {
        const rowsNow = await this.ledger(tx, org, bookingId);
        const net = BigInt(
          collectionOf(b.totalPaise, lock.status, ledgerOf(rowsNow)).netReceivedPaise,
        );
        if (net - BigInt(body.amountPaise) < settlement.chargePaise) {
          throw paymentRule(
            "exceeds_refund_due",
            "The refund would take the money kept below the cancellation charge",
          );
        }
      }
    } else if (pay.returns.length > 0) {
      throw paymentRule("reversal_after_refund", "A payment with a return cannot be reversed");
    }

    const isRefund = body.kind === "REFUND";
    await tx.customerPaymentReturn.create({
      data: {
        organizationId: org,
        paymentId,
        bookingId,
        idempotencyKey: body.idempotencyKey,
        kind: body.kind,
        amountPaise: isRefund ? BigInt(body.amountPaise) : pay.amountPaise,
        method: isRefund ? body.method : null,
        returnedOn: isRefund ? dateOf(body.returnedOn) : null,
        reference: isRefund ? (body.reference ?? null) : null,
        reason: body.reason,
        recordedById: p.employeeId,
        recordedAt: now,
      },
    });
    await this.audit.record(tx, {
      organizationId: org,
      actorUserId: p.userId,
      actorIp: meta.ip,
      requestId: meta.requestId,
      action: isRefund ? "PAYMENT_REFUNDED" : "PAYMENT_REVERSED",
      entityType: "CustomerPayment",
      entityId: paymentId,
      after: { bookingId, kind: body.kind } as Prisma.InputJsonObject,
    });
    await this.reminders.syncBooking(tx, org, bookingId, kolkataToday(now));
    return { id: paymentId, created: true };
  }

  private async replayReturn(
    p: Principal,
    paymentId: string,
    body: PaymentReturnRequest,
  ): Promise<{ id: string; created: boolean }> {
    const org = p.organizationId;
    const existing = await this.prisma.customerPaymentReturn.findFirst({
      where: { organizationId: org, idempotencyKey: body.idempotencyKey },
    });
    const pay = await this.prisma.customerPayment.findFirst({
      where: { id: paymentId, organizationId: org },
      select: { amountPaise: true },
    });
    if (existing && pay && sameReturnRequest(existing, body, paymentId, pay.amountPaise)) {
      return { id: paymentId, created: false };
    }
    throw paymentRule("idempotency_key_reused", "This idempotency key belongs to another return");
  }

  // ---- helpers -----------------------------------------------------------------------------------

  /** Loads the booking in the organisation and the caller's `key` scope (identical 404 otherwise). */
  private async bookingFor(p: Principal, key: PermissionKey, id: string) {
    const b = await this.prisma.booking.findFirst({
      where: { id, organizationId: p.organizationId },
      select: BOOKING_SCOPE_SELECT,
    });
    if (!b || !(await this.access.canAccess(p, key, b))) throw new NotFoundException();
    return b;
  }

  /** The payment's booking inside the caller's `key` scope. The payment is loaded first (404 if missing). */
  private async paymentScope(
    p: Principal,
    key: "finance.create" | "finance.approve",
    paymentId: string,
  ): Promise<ScopedBooking> {
    assertSensitive(p);
    const pay = await this.prisma.customerPayment.findFirst({
      where: { id: paymentId, organizationId: p.organizationId },
      select: { bookingId: true },
    });
    if (!pay) throw new NotFoundException();
    return this.bookingFor(p, key, pay.bookingId);
  }

  private async rights(
    p: Principal,
    b: ScopedBooking,
  ): Promise<{ canRecord: boolean; canReturn: boolean; canSettleCancellation: boolean }> {
    const canReturn = await this.access.canAccess(p, "finance.approve", b);
    return {
      canRecord: await this.access.canAccess(p, "finance.create", b),
      canReturn,
      canSettleCancellation: canReturn && b.status === "CANCELLED",
    };
  }

  /** The latest cancellation settlement revision of a booking, or null (FIN-006). */
  private async latestSettlement(
    db: Pick<Tx, "cancellationSettlement">,
    organizationId: string,
    bookingId: string,
  ): Promise<SettlementRow | null> {
    return db.cancellationSettlement.findFirst({
      where: { organizationId, bookingId },
      orderBy: { revision: "desc" },
      select: {
        revision: true,
        chargePaise: true,
        reason: true,
        setAt: true,
        setBy: { select: { id: true, name: true } },
      },
    });
  }

  private async ledger(db: Pick<Tx, "customerPayment">, organizationId: string, bookingId: string) {
    return db.customerPayment.findMany({
      where: { organizationId, bookingId },
      orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
      include: PAYMENT_INCLUDE,
    });
  }

  private async paymentById(organizationId: string, id: string): Promise<Payment> {
    const row = await this.prisma.customerPayment.findFirstOrThrow({
      where: { id, organizationId },
      include: PAYMENT_INCLUDE,
    });
    return paymentOf(row);
  }
}
