import {
  CURRENCY_CODES,
  CURRENCY_EXPONENTS,
  createSupplierBillRequestSchema,
  type CurrencyCode,
} from "@ghar/contracts";
import { isValidCalendarDate } from "@/features/payments/dates";
import { parseAmountToMinor, parseRupeesToPaise } from "@/features/quotations/money";
import type { CreateSupplierBillBody } from "../api/supplier-bills-api";

/** Raw form values as typed. */
export interface BillFormValues {
  supplierId: string;
  billNo: string;
  billDate: string;
  dueDate: string;
  currency: string;
  amount: string;
  gst: string;
  itcEligible: boolean;
  notes: string;
}

export type BillFormField = keyof BillFormValues;
export type BillFieldErrors = Partial<Record<BillFormField, string>>;

/** Booking context when the dialog is opened from a booking service. */
export interface BillBookingContext {
  bookingId: string;
  bookingServiceId: string;
}

export function emptyBillValues(today: string): BillFormValues {
  return {
    supplierId: "",
    billNo: "",
    billDate: today,
    dueDate: "",
    currency: "INR",
    amount: "",
    gst: "",
    itcEligible: false,
    notes: "",
  };
}

/** The currency codes the form offers (the contract's list; INR first). */
export const BILL_CURRENCY_OPTIONS: readonly CurrencyCode[] = CURRENCY_CODES;

/** Maps a contract path to the form field it belongs to. */
const PATH_FIELD: Record<string, BillFormField> = {
  supplierId: "supplierId",
  billNo: "billNo",
  billDate: "billDate",
  dueDate: "dueDate",
  currency: "currency",
  amountMinor: "amount",
  gstMinor: "gst",
  itcEligible: "itcEligible",
  notes: "notes",
  bookingId: "supplierId",
};

/**
 * Builds the create-bill body. An INR bill sends the GST included (required, "0" when none) and the ITC flag; a
 * foreign bill sends neither field. Amounts are parsed with the shared string-only parser in the bill's currency.
 * The contract schema has the last word on shape, and its issues are mapped back to the fields.
 */
export function buildBillBody(
  values: BillFormValues,
  today: string,
  context?: BillBookingContext,
): { ok: true; body: CreateSupplierBillBody } | { ok: false; errors: BillFieldErrors } {
  const errors: BillFieldErrors = {};
  const currency = values.currency as CurrencyCode;
  const isInr = currency === "INR";

  if (values.supplierId === "") errors.supplierId = "Choose a supplier.";
  const billNo = values.billNo.trim();
  if (billNo === "") errors.billNo = "Enter the supplier's bill number.";
  if (!isValidCalendarDate(values.billDate)) errors.billDate = "Enter a valid bill date.";
  const dueDate = values.dueDate.trim();
  if (dueDate !== "" && !isValidCalendarDate(dueDate)) errors.dueDate = "Enter a valid due date.";
  if (!(currency in CURRENCY_EXPONENTS)) errors.currency = "Choose a currency.";

  const amount = parseAmountToMinor(values.amount, CURRENCY_EXPONENTS[currency] ?? 2);
  if (!amount.ok) errors.amount = amount.message;
  else if (amount.value === "0") errors.amount = "The bill total must be more than zero.";

  let gstMinor: string | undefined;
  if (isInr) {
    if (values.gst.trim() === "") errors.gst = "Enter the GST included, or 0 if there is none.";
    else {
      const parsed = parseRupeesToPaise(values.gst);
      if (parsed.ok) gstMinor = parsed.value;
      else errors.gst = parsed.message;
    }
  }

  const notes = values.notes.trim();
  if (notes.length > 2000) errors.notes = "Keep the notes to 2,000 characters.";

  if (Object.keys(errors).length > 0 || !amount.ok) return { ok: false, errors };

  const body: CreateSupplierBillBody = {
    supplierId: values.supplierId,
    billNo,
    billDate: values.billDate,
    ...(dueDate === "" ? {} : { dueDate }),
    currency,
    amountMinor: amount.value,
    ...(gstMinor !== undefined ? { gstMinor } : {}),
    ...(isInr ? { itcEligible: values.itcEligible } : {}),
    ...(context
      ? { bookingId: context.bookingId, bookingServiceId: context.bookingServiceId }
      : {}),
    ...(notes === "" ? {} : { notes }),
  };
  const check = createSupplierBillRequestSchema.safeParse(body);
  if (check.success) return { ok: true, body };

  const mapped: BillFieldErrors = {};
  for (const issue of check.error.issues) {
    const field = PATH_FIELD[String(issue.path[0] ?? "")];
    if (field && !mapped[field]) mapped[field] = issue.message;
  }
  return {
    ok: false,
    errors: Object.keys(mapped).length > 0 ? mapped : { billNo: "Check the entry and try again." },
  };
}
