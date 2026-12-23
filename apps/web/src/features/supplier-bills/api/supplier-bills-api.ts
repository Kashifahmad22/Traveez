import type { z } from "zod";
import {
  createSupplierBillRequestSchema,
  cancelSupplierBillRequestSchema,
  recordSupplierPaymentRequestSchema,
  reverseSupplierPaymentRequestSchema,
  supplierBillDetailSchema,
  supplierBillListResultSchema,
  type SupplierBillDetail,
  type SupplierBillStatus,
} from "@ghar/contracts";
import { toQueryString } from "@/features/customers/api/customers-api";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

export const BILL_PAGE_SIZE = 25;

export type SupplierBillListResult = z.output<typeof supplierBillListResultSchema>;

/** Request bodies as the form builds them: optional fields may be left out (schema defaults are not added here). */
export type CreateSupplierBillBody = z.input<typeof createSupplierBillRequestSchema>;
export type RecordSupplierPaymentBody = Omit<
  z.input<typeof recordSupplierPaymentRequestSchema>,
  "idempotencyKey"
>;
export type RecordSupplierPaymentRequestBody = RecordSupplierPaymentBody & {
  idempotencyKey: string;
};

export interface BillListFilters {
  page: number;
  status?: SupplierBillStatus | undefined;
  overdue?: boolean | undefined;
  supplierId?: string | undefined;
  bookingId?: string | undefined;
}

/**
 * FIN-008 supplier-bill endpoints (orchestrator-owned contract: packages/contracts/src/supplier-bills.ts, D-091).
 * Bodies are checked with the contract schema before they are sent; the body sent is the one the user built, so a
 * field the form does not send (for example TDS on a foreign bill) is not added by a schema default. Responses are
 * validated on arrival. The UI never computes a total, settlement or outstanding amount.
 */
export function createSupplierBillsApi(client: ApiClient) {
  const one = (billId: string) => `/supplier-bills/${encodeURIComponent(billId)}`;
  return {
    /** GET /supplier-bills [finance.view]. Newest bill date first. */
    list(filters: BillListFilters, signal?: AbortSignal): Promise<SupplierBillListResult> {
      return client.get(
        `/supplier-bills${toQueryString({
          page: filters.page,
          pageSize: BILL_PAGE_SIZE,
          status: filters.status,
          overdue: filters.overdue ? "true" : undefined,
          supplierId: filters.supplierId,
          bookingId: filters.bookingId,
        })}`,
        supplierBillListResultSchema,
        { signal },
      );
    },

    /** GET /supplier-bills/:id [finance.view]. 404 covers missing, foreign and out-of-scope bills. */
    get(billId: string, signal?: AbortSignal): Promise<SupplierBillDetail> {
      return client.get(one(billId), supplierBillDetailSchema, { signal });
    },

    /** POST /supplier-bills [finance.create]. 201 with the detail. */
    create(body: CreateSupplierBillBody): Promise<SupplierBillDetail> {
      createSupplierBillRequestSchema.parse(body);
      return client.post("/supplier-bills", body, supplierBillDetailSchema);
    },

    /** POST /supplier-bills/:id/cancel [finance.edit]. Needs a reason and nothing settled. */
    cancel(billId: string, reason: string): Promise<SupplierBillDetail> {
      const body = cancelSupplierBillRequestSchema.parse({ reason });
      return client.post(`${one(billId)}/cancel`, body, supplierBillDetailSchema);
    },

    /** POST /supplier-bills/:id/payments [finance.create]. 201, or 200 for an idempotent replay. */
    recordPayment(
      billId: string,
      body: RecordSupplierPaymentRequestBody,
    ): Promise<SupplierBillDetail> {
      recordSupplierPaymentRequestSchema.parse(body);
      return client.post(`${one(billId)}/payments`, body, supplierBillDetailSchema);
    },

    /** POST /supplier-payments/:id/reverse [finance.approve]. Returns the detail of the payment's bill. */
    reversePayment(paymentId: string, reason: string): Promise<SupplierBillDetail> {
      const body = reverseSupplierPaymentRequestSchema.parse({ reason });
      return client.post(
        `/supplier-payments/${encodeURIComponent(paymentId)}/reverse`,
        body,
        supplierBillDetailSchema,
      );
    },
  };
}

export type SupplierBillsApi = ReturnType<typeof createSupplierBillsApi>;
export const supplierBillsApi: SupplierBillsApi = createSupplierBillsApi(apiClient);
