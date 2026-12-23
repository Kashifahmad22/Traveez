import { http, HttpResponse } from "msw";
import { supplierBillList } from "../supplier-bill-fixtures";

export const BILLS_API = "/api/v1";
export const BILLS_URL = `${BILLS_API}/supplier-bills`;
export const BILL_URL = (billId: string) => `${BILLS_URL}/${billId}`;

/** Default for the supplier bill routes: an empty list. Tests serve their own bills and writes with server.use(). */
export function supplierBillDefaultHandlers() {
  return [http.get(BILLS_URL, () => HttpResponse.json(supplierBillList([])))];
}
