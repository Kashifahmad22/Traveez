import {
  CURRENCY_EXPONENTS,
  PAYMENT_METHODS,
  recordSupplierPaymentRequestSchema,
  type CurrencyCode,
} from "@ghar/contracts";
import { isValidCalendarDate } from "@/features/payments/dates";
import { parseAmountToMinor, parseRupeesToPaise } from "@/features/quotations/money";
import type { RecordSupplierPaymentBody } from "../api/supplier-bills-api";

/** Raw form values as typed. Amounts are major-unit text; they become minor-unit strings only in buildPaymentBody. */
export interface PaymentFormValues {
  amount: string;
  tds: string;
  inrPaid: string;
  paidOn: string;
  method: string;
  reference: string;
  notes: string;
}

export type PaymentFormField = keyof PaymentFormValues;
export type PaymentFieldErrors = Partial<Record<PaymentFormField, string>>;

export function emptyPaymentValues(today: string): PaymentFormValues {
  return { amount: "", tds: "", inrPaid: "", paidOn: today, method: "", reference: "", notes: "" };
}

/** Placeholder key for the shape check only; the real key is added at submit. */
const SHAPE_CHECK_KEY = "00000000-0000-7000-8000-000000000000";

/**
 * Builds the record-payment body for one bill (without its idempotency key). The bill's currency decides the fields:
 * an INR bill takes an optional TDS and no INR-paid figure; a foreign bill takes the INR actually paid (required) and
 * no TDS field at all. Amounts go through the shared string-only parser, so nothing here is a float. The server still
 * decides the business rules (outstanding balance, future date); this checks shape, a positive amount and the date.
 */
export function buildPaymentBody(
  values: PaymentFormValues,
  currency: CurrencyCode,
  today: string,
): { ok: true; body: RecordSupplierPaymentBody } | { ok: false; errors: PaymentFieldErrors } {
  const errors: PaymentFieldErrors = {};
  const isInr = currency === "INR";

  const amount = parseAmountToMinor(values.amount, CURRENCY_EXPONENTS[currency]);
  if (!amount.ok) errors.amount = amount.message;
  else if (amount.value === "0") errors.amount = "The amount must be more than zero.";

  let tdsMinor: string | undefined;
  if (isInr && values.tds.trim() !== "") {
    const parsed = parseRupeesToPaise(values.tds);
    if (parsed.ok) tdsMinor = parsed.value;
    else errors.tds = parsed.message;
  }

  let inrPaise: string | undefined;
  if (!isInr) {
    const parsed = parseRupeesToPaise(values.inrPaid);
    if (!parsed.ok) errors.inrPaid = parsed.message;
    else if (parsed.value === "0") errors.inrPaid = "The INR paid must be more than zero.";
    else inrPaise = parsed.value;
  }

  if (!isValidCalendarDate(values.paidOn)) errors.paidOn = "Enter a valid date.";
  else if (values.paidOn > today) errors.paidOn = "The payment date cannot be in the future.";

  if (!(PAYMENT_METHODS as readonly string[]).includes(values.method)) {
    errors.method = "Choose how the money was paid.";
  }
  const reference = values.reference.trim();
  if (reference === "") errors.reference = "Enter a reference, such as a UTR or cheque number.";
  else if (reference.length > 100) errors.reference = "Keep the reference to 100 characters.";
  const notes = values.notes.trim();
  if (notes.length > 1000) errors.notes = "Keep the notes to 1,000 characters.";

  if (!amount.ok || Object.keys(errors).length > 0) return { ok: false, errors };

  const body: RecordSupplierPaymentBody = {
    amountMinor: amount.value,
    ...(isInr && tdsMinor !== undefined ? { tdsMinor } : {}),
    ...(inrPaise !== undefined ? { inrPaise } : {}),
    paidOn: values.paidOn,
    method: values.method as RecordSupplierPaymentBody["method"],
    reference,
    ...(notes === "" ? {} : { notes }),
  };
  const check = recordSupplierPaymentRequestSchema.safeParse({
    ...body,
    idempotencyKey: SHAPE_CHECK_KEY,
  });
  if (!check.success) return { ok: false, errors: { reference: "Check the entry and try again." } };
  return { ok: true, body };
}
