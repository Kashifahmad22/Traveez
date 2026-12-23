import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { ApiError } from "@/lib/api/errors";
import { INVOICE_BUSINESS_RULE_CODES } from "@ghar/contracts";

type InvoiceBusinessRuleCode = (typeof INVOICE_BUSINESS_RULE_CODES)[number];

/** Copy for a missing permission on the invoice routes. The API names the key in requiredPermission. */
export const INVOICE_ACCESS_MESSAGE = "You need customer payments access to see this.";
export const INVOICE_FORBIDDEN_MESSAGE = "You do not have permission to make this change.";
export const INVOICE_NOT_FOUND_MESSAGE = "Invoice not found or not available to you.";
export const INVOICE_CONFLICT_MESSAGE =
  "This was already submitted with different details. Close the dialog and try again.";
export const INVOICE_LIST_FORBIDDEN_MESSAGE = "You do not have permission to see invoices.";

/** Every INVOICE_BUSINESS_RULE_CODES entry in plain words (exhaustive by type). Server text is never shown raw. */
const RULE_MESSAGES: Record<InvoiceBusinessRuleCode, string> = {
  booking_not_confirmed:
    "Only a confirmed or completed booking can be invoiced. Confirm the booking first.",
  invoice_exists:
    "This booking already has an invoice that is not fully credited. Open it to see its balance.",
  pricing_missing:
    "The accepted quotation has no stored pricing, so an invoice cannot be drafted from it.",
  seller_details_incomplete:
    "Add the GST registration's address in Settings before issuing invoices.",
  registration_not_supported:
    "Invoices need a regular GST registration. Check the registration in Settings.",
  registration_changed:
    "The default GST registration has changed since this quotation was made. Check the registrations in Settings.",
  billing_address_required:
    "Enter the billing address. A customer with a GST number needs one on the invoice.",
  date_in_future: "The date cannot be in the future. Check the date.",
  date_before_invoice: "The credit note date cannot be before the invoice date. Check the date.",
  exceeds_invoice_balance: "This amount is more than the balance on the invoice. Check the amount.",
  invoice_fully_credited:
    "This invoice is already fully credited, so no more credit notes can be issued.",
};

export function invoiceRuleCode(error: unknown): InvoiceBusinessRuleCode | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const found = error.fieldErrors.find(
    (f) => f.path === "" && (INVOICE_BUSINESS_RULE_CODES as readonly string[]).includes(f.code),
  );
  return found ? (found.code as InvoiceBusinessRuleCode) : undefined;
}

function namesCustomerPayments(error: ApiError): boolean {
  return error.requiredPermission === "sensitive.customer_payments";
}

/** Plain-words message for a failed invoice write (issue, credit note, GST address). */
export function invoiceWriteMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 403) {
    return namesCustomerPayments(error) ? INVOICE_ACCESS_MESSAGE : INVOICE_FORBIDDEN_MESSAGE;
  }
  if (error.status === 404) return INVOICE_NOT_FOUND_MESSAGE;
  const rule = invoiceRuleCode(error);
  if (rule) return RULE_MESSAGES[rule];
  if (error.status === 409 || error.code === "IDEMPOTENCY_CONFLICT")
    return INVOICE_CONFLICT_MESSAGE;
  if (error.status === 0) return error.message;
  if (error.status === 400 && error.fieldErrors.length > 0) return "Check the entry and try again.";
  return GENERIC_ERROR_MESSAGE;
}

/** Plain-words message for a failed read (list, detail, PDF). */
export function invoiceReadMessage(error: unknown, kind: "list" | "detail" = "detail"): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 403) {
    if (namesCustomerPayments(error)) return INVOICE_ACCESS_MESSAGE;
    return kind === "list" ? INVOICE_LIST_FORBIDDEN_MESSAGE : INVOICE_FORBIDDEN_MESSAGE;
  }
  if (error.status === 404) return INVOICE_NOT_FOUND_MESSAGE;
  if (error.status === 0) return error.message;
  return GENERIC_ERROR_MESSAGE;
}
