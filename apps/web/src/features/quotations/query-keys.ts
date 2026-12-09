/**
 * TanStack keys for the quotation screens. Every write invalidates `["quotations"]` as a whole, so the
 * enquiry list, the quotation page, its shares and any loaded version refresh together.
 */
export const quotationKeys = {
  all: ["quotations"] as const,
  list: (enquiryId: string) => ["quotations", "list", enquiryId] as const,
  detail: (quotationId: string) => ["quotations", "detail", quotationId] as const,
  version: (quotationId: string, versionNo: number) =>
    ["quotations", "version", quotationId, versionNo] as const,
  shares: (quotationId: string) => ["quotations", "shares", quotationId] as const,
};
