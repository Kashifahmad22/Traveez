/**
 * TanStack keys for invoices. Every invoice write invalidates `invoiceKeys.all`, so the booking section, the list
 * and the detail are re-read from the server together.
 */
export const invoiceKeys = {
  all: ["invoices"] as const,
  list: (filters: { bookingId?: string | undefined; status?: string | undefined; page: number }) =>
    ["invoices", "list", filters] as const,
  detail: (invoiceId: string) => ["invoices", "detail", invoiceId] as const,
};
