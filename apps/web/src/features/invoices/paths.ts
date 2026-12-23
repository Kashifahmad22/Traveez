/** Screen paths for FIN-004. The list is the nav item (finance.view + sensitive.customer_payments). */
export const INVOICES_PATH = "/finance/invoices";

export function invoicePath(invoiceId: string): string {
  return `${INVOICES_PATH}/${encodeURIComponent(invoiceId)}`;
}
