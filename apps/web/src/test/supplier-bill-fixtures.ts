import {
  supplierBillDetailSchema,
  supplierBillListResultSchema,
  supplierBillSummarySchema,
  supplierPaymentSchema,
  type SupplierBillDetail,
  type SupplierBillSummary,
  type SupplierPayment,
} from "@ghar/contracts";
import { uid } from "./admin-fixtures";
import { BOOKING_NUMBER, BOOKING_ONE, BOOKING_TEST_TIME } from "./booking-fixtures";
import { SERVICE_ONE } from "./booking-service-fixtures";
import { IDS } from "./fixtures";
import { SUPPLIER_HOTEL } from "./supplier-fixtures";

export const BILL_INR = uid(0x8501);
export const BILL_THB = uid(0x8502);
export const BILL_PAID = uid(0x8503);
export const PAYMENT_ONE = uid(0x8511);
export const PAYMENT_TWO = uid(0x8512);

const RECORDER = { employeeId: IDS.employee, name: "Asha Verma" };
const REVERSER = { employeeId: IDS.user, name: "Ravi Kumar" };

/** One bill as the list returns it. Settlement figures are the server's strings; the UI never recomputes them. */
export function supplierBillSummary(
  overrides: Partial<SupplierBillSummary> = {},
): SupplierBillSummary {
  return supplierBillSummarySchema.parse({
    id: BILL_INR,
    supplier: { supplierId: SUPPLIER_HOTEL, name: "Sea View Resort", category: "HOTEL" },
    billNo: "SV/2026/114",
    billDate: "2026-12-01",
    dueDate: "2026-12-15",
    currency: "INR",
    amountMinor: "4500000",
    gstMinor: "225000",
    itcEligible: true,
    booking: { bookingId: BOOKING_ONE, number: BOOKING_NUMBER },
    status: "PARTIALLY_PAID",
    settledMinor: "1000000",
    outstandingMinor: "3500000",
    overdue: true,
    createdAt: BOOKING_TEST_TIME,
    ...overrides,
  });
}

export function supplierPayment(overrides: Partial<SupplierPayment> = {}): SupplierPayment {
  return supplierPaymentSchema.parse({
    id: PAYMENT_ONE,
    amountMinor: "1000000",
    tdsMinor: "0",
    inrPaise: null,
    paidOn: "2026-12-05",
    method: "BANK_TRANSFER",
    reference: "UTR904411",
    notes: null,
    recordedBy: RECORDER,
    recordedAt: BOOKING_TEST_TIME,
    reversal: null,
    canReverse: true,
    ...overrides,
  });
}

/** A reversed payment, as the detail returns it (kept on the bill, with its reason). */
export function reversedPayment(overrides: Partial<SupplierPayment> = {}): SupplierPayment {
  return supplierPayment({
    id: PAYMENT_TWO,
    reference: "UTR000001",
    canReverse: false,
    reversal: {
      reason: "Keyed against the wrong bill",
      reversedBy: REVERSER,
      reversedAt: BOOKING_TEST_TIME,
    },
    ...overrides,
  });
}

/** A bill's detail: the summary plus its service, notes, actions and payments (oldest first). */
export function supplierBillDetail(
  overrides: Partial<SupplierBillDetail> = {},
): SupplierBillDetail {
  const summary = supplierBillSummary();
  return supplierBillDetailSchema.parse({
    ...summary,
    bookingService: {
      serviceId: SERVICE_ONE,
      lineNo: 1,
      description: "Hotel stay, Goa beach resort",
    },
    notes: "Advance for the Goa stay.",
    cancellationReason: null,
    createdBy: RECORDER,
    allowedActions: ["pay", "cancel"],
    payments: [supplierPayment()],
    ...overrides,
  });
}

export function supplierBillList(items: SupplierBillSummary[], total = items.length, page = 1) {
  return supplierBillListResultSchema.parse({ items, page, pageSize: 25, total });
}
