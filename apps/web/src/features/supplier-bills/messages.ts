import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { ApiError } from "@/lib/api/errors";
import { SUPPLIER_BILL_BUSINESS_RULE_CODES } from "@ghar/contracts";

type SupplierBillBusinessRuleCode = (typeof SUPPLIER_BILL_BUSINESS_RULE_CODES)[number];

/** Copy for a missing permission on these routes. The API names the key in requiredPermission. */
export const SUPPLIER_PAYMENTS_ACCESS_MESSAGE = "You need supplier payments access to see this.";
export const BILL_FORBIDDEN_MESSAGE = "You do not have permission to make this change.";
export const BILL_NOT_FOUND_MESSAGE = "Bill not found or not available to you.";
export const BILL_PAYMENT_CONFLICT_MESSAGE =
  "This payment was already recorded with different details. Close the dialog and try again.";
export const BILL_LIST_FORBIDDEN_MESSAGE = "You do not have permission to see supplier bills.";

/** Every SUPPLIER_BILL_BUSINESS_RULE_CODES entry in plain words (exhaustive by type). Server text is never shown. */
const RULE_MESSAGES: Record<SupplierBillBusinessRuleCode, string> = {
  supplier_not_found:
    "This supplier is not available to you. Choose another supplier from the list.",
  duplicate_bill:
    "A bill with this number already exists for this supplier. Check the bill number.",
  supplier_mismatch:
    "The booking service has a different supplier. Choose that supplier, or change the service first.",
  bill_cancelled: "This bill is cancelled, so nothing more can be paid or cancelled on it.",
  bill_has_payments:
    "This bill has payments recorded, so it cannot be cancelled. Reverse the payments first if they were entered in error.",
  exceeds_outstanding:
    "This amount is more than the balance still due on the bill. Check the amount.",
  payment_in_future: "The payment date cannot be in the future. Check the date.",
  already_reversed: "This payment has already been reversed.",
  inr_amount_required: "Enter the INR actually paid for this bill.",
  inr_amount_not_allowed: "INR paid is only recorded for bills in a currency other than INR.",
  tds_not_allowed: "TDS can only be recorded on an INR bill.",
};

export function billRuleCode(error: unknown): SupplierBillBusinessRuleCode | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const found = error.fieldErrors.find(
    (f) =>
      f.path === "" && (SUPPLIER_BILL_BUSINESS_RULE_CODES as readonly string[]).includes(f.code),
  );
  return found ? (found.code as SupplierBillBusinessRuleCode) : undefined;
}

/**
 * Plain-words message for a failed bill write. `kind` decides the 409 copy: a reused payment key with other details
 * is the only conflict these routes answer.
 */
export function billWriteMessage(error: unknown, kind: "payment" | "other" = "other"): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 403) {
    return error.requiredPermission === "sensitive.supplier_payments"
      ? SUPPLIER_PAYMENTS_ACCESS_MESSAGE
      : BILL_FORBIDDEN_MESSAGE;
  }
  if (error.status === 404) return BILL_NOT_FOUND_MESSAGE;
  const rule = billRuleCode(error);
  if (rule !== undefined) return RULE_MESSAGES[rule];
  if (error.status === 409 || error.code === "IDEMPOTENCY_CONFLICT") {
    return kind === "payment"
      ? BILL_PAYMENT_CONFLICT_MESSAGE
      : "This bill changed while you were working. Reload and try again.";
  }
  if (error.status === 0) return error.message;
  if (error.status === 400 && error.fieldErrors.length > 0) return "Check the entry and try again.";
  return GENERIC_ERROR_MESSAGE;
}

/** Plain-words message for a failed read (list or detail). */
export function billReadMessage(error: unknown, kind: "list" | "detail"): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 403) {
    return error.requiredPermission === "sensitive.supplier_payments"
      ? SUPPLIER_PAYMENTS_ACCESS_MESSAGE
      : kind === "list"
        ? BILL_LIST_FORBIDDEN_MESSAGE
        : BILL_FORBIDDEN_MESSAGE;
  }
  if (error.status === 404) return BILL_NOT_FOUND_MESSAGE;
  if (error.status === 0) return error.message;
  return GENERIC_ERROR_MESSAGE;
}
