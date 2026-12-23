/**
 * Views of supplier bills and payments (FIN-008-BE, D-091). Built from persisted rows only; settlement comes
 * from the contract's `billSettlement` (the one place the formula lives). Every view passes its strict contract
 * schema before it leaves the server; amounts are strings (integer minor units). The supplier appears as id,
 * name and category only; bank details never appear.
 */
import {
  type SupplierBillDetail,
  type SupplierBillStatus,
  type SupplierBillSummary,
  type SupplierPayment,
  billSettlement,
  supplierBillDetailSchema,
  supplierBillSummarySchema,
  supplierPaymentSchema,
} from "@ghar/contracts";
import type { Prisma } from "../generated/prisma/client";
import { dayOf } from "./supplier-bill-rules";

/** Payments oldest first (recordedAt, id), each with its recorder and reversal. */
export const BILL_INCLUDE = {
  supplier: { select: { id: true, name: true, category: true } },
  booking: { select: { id: true, number: true } },
  bookingService: { select: { id: true, lineNo: true, description: true } },
  createdBy: { select: { id: true, name: true } },
  payments: {
    orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
    include: {
      recordedBy: { select: { id: true, name: true } },
      reversal: { include: { reversedBy: { select: { id: true, name: true } } } },
    },
  },
} satisfies Prisma.SupplierBillInclude;

export type BillRow = Prisma.SupplierBillGetPayload<{ include: typeof BILL_INCLUDE }>;
type PaymentRow = BillRow["payments"][number];

/** What the caller may do with the bill, from its keys and record scope (the state rules are applied here). */
export interface BillRights {
  canPay: boolean;
  canEdit: boolean;
  canApprove: boolean;
}

const iso = (d: Date): string => d.toISOString();
const ref = (e: { id: string; name: string }) => ({ employeeId: e.id, name: e.name });

/** Settlement of a loaded bill (integer minor units of its currency). */
export function billStateOf(row: BillRow): {
  status: SupplierBillStatus;
  settled: bigint;
  outstanding: bigint;
} {
  const s = billSettlement({
    amountMinor: row.amountMinor,
    payments: row.payments.map((p) => ({
      amountMinor: p.amountMinor,
      tdsMinor: p.tdsMinor,
      reversed: p.reversal !== null,
    })),
    cancelled: row.cancelledAt !== null,
  });
  return { status: s.status, settled: s.settledMinor, outstanding: s.outstandingMinor };
}

/** Overdue: due before today (Asia/Kolkata) and neither PAID nor CANCELLED. */
function overdueOf(row: BillRow, status: SupplierBillStatus, today: string): boolean {
  return (
    row.dueDate !== null &&
    (status === "UNPAID" || status === "PARTIALLY_PAID") &&
    dayOf(row.dueDate) < today
  );
}

function summaryFields(row: BillRow, today: string) {
  const state = billStateOf(row);
  return {
    id: row.id,
    supplier: {
      supplierId: row.supplier.id,
      name: row.supplier.name,
      category: row.supplier.category,
    },
    billNo: row.billNo,
    billDate: dayOf(row.billDate),
    dueDate: row.dueDate === null ? null : dayOf(row.dueDate),
    currency: row.currency,
    amountMinor: row.amountMinor.toString(),
    gstMinor: row.gstMinor === null ? null : row.gstMinor.toString(),
    itcEligible: row.itcEligible,
    booking:
      row.booking === null ? null : { bookingId: row.booking.id, number: row.booking.number },
    status: state.status,
    settledMinor: state.settled.toString(),
    outstandingMinor: state.outstanding.toString(),
    overdue: overdueOf(row, state.status, today),
    createdAt: iso(row.createdAt),
  };
}

/** The list row of a bill (strict contract schema). */
export function billSummaryOf(row: BillRow, today: string): SupplierBillSummary {
  return supplierBillSummarySchema.parse(summaryFields(row, today));
}

/** One payment as the contract shows it; `canReverse` is decided by the caller (keys and scope). */
export function supplierPaymentOf(row: PaymentRow, canReverse: boolean): SupplierPayment {
  return supplierPaymentSchema.parse({
    id: row.id,
    amountMinor: row.amountMinor.toString(),
    tdsMinor: row.tdsMinor.toString(),
    inrPaise: row.inrPaise === null ? null : row.inrPaise.toString(),
    paidOn: dayOf(row.paidOn),
    method: row.method,
    reference: row.reference,
    notes: row.notes,
    recordedBy: ref(row.recordedBy),
    recordedAt: iso(row.recordedAt),
    reversal:
      row.reversal === null
        ? null
        : {
            reason: row.reversal.reason,
            reversedBy: ref(row.reversal.reversedBy),
            reversedAt: iso(row.reversal.reversedAt),
          },
    canReverse,
  });
}

/** The bill detail: summary, the service, notes, the creator, the allowed actions and the payments. */
export function supplierBillDetailOf(
  row: BillRow,
  today: string,
  rights: BillRights,
): SupplierBillDetail {
  const summary = summaryFields(row, today);
  const cancelled = row.cancelledAt !== null;
  const actions: ("pay" | "cancel")[] = [];
  if (rights.canPay && !cancelled && summary.status !== "PAID") actions.push("pay");
  if (rights.canEdit && !cancelled && summary.settledMinor === "0") actions.push("cancel");
  const payments = row.payments.map((p) =>
    supplierPaymentOf(p, rights.canApprove && p.reversal === null),
  );
  return supplierBillDetailSchema.parse({
    ...summary,
    bookingService:
      row.bookingService === null
        ? null
        : {
            serviceId: row.bookingService.id,
            lineNo: row.bookingService.lineNo,
            description: row.bookingService.description,
          },
    notes: row.notes,
    cancellationReason: row.cancellationReason,
    createdBy: ref(row.createdBy),
    allowedActions: actions,
    payments,
  });
}
