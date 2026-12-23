/** Screen paths for FIN-008. The list is the nav item (finance.view + sensitive.supplier_payments). */
export const SUPPLIER_BILLS_PATH = "/finance/supplier-bills";

export function supplierBillPath(billId: string): string {
  return `${SUPPLIER_BILLS_PATH}/${encodeURIComponent(billId)}`;
}
