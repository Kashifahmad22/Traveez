/** Screen paths for QUO-001/QUO-002. The index is the nav item; the quotation page sits under it (quotations.view). */
export const QUOTATIONS_PATH = "/trips/quotations";

export function quotationPath(quotationId: string): string {
  return `${QUOTATIONS_PATH}/${encodeURIComponent(quotationId)}`;
}
