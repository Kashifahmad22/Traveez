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
  rate_overlap:
    "This rate overlaps another active rate for the same room category and meal plan on a day both apply. Change the dates or the days, or revise the existing rate instead.",
  outside_contract:
    "The rate's dates fall outside the contract's dates. Change the rate's dates or the contract's dates so the rate sits inside the contract.",
  contract_cancelled: "This contract is cancelled, so it cannot take new rates.",
  contract_has_active_rates:
    "This contract still has active rates. Retire or revise them before cancelling the contract.",
  room_archived: "This room category is archived, so it cannot take new rates. Restore it first.",
  rate_not_active:
    "This rate is no longer active, so it cannot be changed. Reload to see its latest version.",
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

/**
 * Message for a failed SUP-2 write (rooms, availability, contracts, rates). Every 409 is a stale record:
 * the same reload prompt as the other catalogue writes. Business-rule codes use the copy above.
 */
export function hotelRatesMutationMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 409) return CATALOG_VERSION_CONFLICT_MESSAGE;
  return catalogMutationMessage(error);
}

/** SUP-3 transport rate and availability copy for the business-rule codes it can return (422). */
const TRANSPORT_RATE_MESSAGES: Readonly<Record<string, string>> = {
  rate_overlap:
    "This rate overlaps another active rate for this vehicle with the same basis (and the same route or package name) on a day both apply. Change the dates or the days, or revise the existing rate instead.",
  rate_not_active:
    "This rate is no longer active, so it cannot be changed. Reload to see its latest version.",
  record_archived: CATALOG_ARCHIVED_MESSAGE,
};

/**
 * Message for a failed SUP-3 write (vehicle availability, transport rates). A 409 is a stale record and gets
 * the reload prompt. A 403 uses the standard permission copy (the rate routes need sensitive.transport_costs).
 * Only the transport codes above are mapped here; anything else falls back to the shared copy.
 */
export function transportRatesMutationMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 409) return CATALOG_VERSION_CONFLICT_MESSAGE;
  if (error instanceof ApiError) {
    const codes = [error.code, ...error.fieldErrors.map((f) => f.code)];
    const known = codes.find((code) => TRANSPORT_RATE_MESSAGES[code] !== undefined);
    if (known !== undefined) return TRANSPORT_RATE_MESSAGES[known] ?? GENERIC_ERROR_MESSAGE;
  }
  return mutationErrorMessage(error);
}
