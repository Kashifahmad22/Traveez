import { SUPPLIER_NOT_AVAILABLE } from "@ghar/contracts";
import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { mutationErrorMessage } from "@/features/admin/api-messages";
import { ApiError } from "@/lib/api/errors";

export const CATALOG_VERSION_CONFLICT_MESSAGE =
  "This record was changed by someone else while you were editing. Reload the latest version to see their changes, then try again.";
export const CATALOG_ARCHIVED_MESSAGE =
  "This record is archived. Restore it before making changes.";

/** Business-rule and field codes from the catalogue contract, with fixed copy. */
const CODE_MESSAGES: Readonly<Record<string, string>> = {
  [SUPPLIER_NOT_AVAILABLE]:
    "Choose an active supplier of this type that you can see. Archived suppliers are not available.",
  record_archived: CATALOG_ARCHIVED_MESSAGE,
  supplier_archived:
    "The linked supplier is archived. Choose another supplier, or restore it first.",
  already_archived: "This record is already archived.",
  not_archived: "This record is not archived.",
};

/** Message for a contract code on a field or a whole request, if the code is known. */
export function catalogCodeMessage(code: string | undefined): string | undefined {
  return code === undefined ? undefined : CODE_MESSAGES[code];
}

/** The first known business code in a failed response, whatever its status or field path. */
export function catalogBusinessCode(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  return error.fieldErrors.find((f) => CODE_MESSAGES[f.code] !== undefined)?.code;
}

/** Message for a failed catalogue write. Server text is shown only for validation and rule failures. */
export function catalogMutationMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 409 && error.code === "VERSION_CONFLICT") {
    return CATALOG_VERSION_CONFLICT_MESSAGE;
  }
  const code = catalogBusinessCode(error);
  if (code) return CODE_MESSAGES[code] ?? mutationErrorMessage(error);
  return mutationErrorMessage(error);
}
