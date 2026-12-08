import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { mutationErrorMessage } from "@/features/admin/api-messages";
import { ApiError } from "@/lib/api/errors";

export const SUPPLIER_VERSION_CONFLICT_MESSAGE =
  "This supplier was changed by someone else while you were editing. Reload the latest version and try again.";
export const SUPPLIER_ARCHIVED_MESSAGE =
  "This supplier is archived. Restore it before making changes.";
export const GST_VERIFICATION_RESET_NOTE =
  "Changing the GST status, GSTIN or registered state resets verification to Unverified. An employee with approval rights must verify it again.";

/** 422 business-rule sub-codes (fieldErrors with an empty path) and 400 codes with a fixed meaning. */
const CODE_MESSAGES: Readonly<Record<string, string>> = {
  already_archived: "This supplier is already archived.",
  not_archived: "This supplier is not archived.",
  supplier_archived: SUPPLIER_ARCHIVED_MESSAGE,
  gst_not_registered:
    "Only a supplier whose GST status is Registered can have its GST verified. Set the status to Registered first.",
  category_not_in_family: "Choose a category from this list.",
};

/** Copy for a known contract code, if there is one. */
export function supplierCodeMessage(code: string | undefined): string | undefined {
  return code === undefined ? undefined : CODE_MESSAGES[code];
}

export function supplierBusinessCode(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  return error.fieldErrors.find((f) => f.code !== undefined && f.code in CODE_MESSAGES)?.code;
}

/** Message for a failed supplier write. Server text is shown only for validation and rule failures. */
export function supplierMutationMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 409 && error.code === "VERSION_CONFLICT") {
    return SUPPLIER_VERSION_CONFLICT_MESSAGE;
  }
  const code = supplierBusinessCode(error);
  if (code) return CODE_MESSAGES[code] ?? mutationErrorMessage(error);
  return mutationErrorMessage(error);
}
