import { hasSensitive, type CurrentUser } from "@ghar/contracts";

/**
 * The Revenue column and card show only when the caller holds sensitive.financial_reports AND the rows carry
 * revenuePaise. The API omits the field without the key; this check only keeps the screen consistent with it.
 */
export function showRevenue(
  user: CurrentUser,
  rows: readonly { revenuePaise?: string | undefined }[],
): boolean {
  return (
    hasSensitive(user, "sensitive.financial_reports") &&
    rows.some((row) => row.revenuePaise !== undefined)
  );
}
