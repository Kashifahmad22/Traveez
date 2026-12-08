import {
  archiveSupplierRequestSchema,
  createSupplierRequestSchema,
  restoreSupplierRequestSchema,
  supplierDetailSchema,
  supplierGstVerificationRequestSchema,
  supplierListResultSchema,
  SUPPLIER_FAMILY_BASE,
  updateSupplierRequestSchema,
  type CreateSupplierRequest,
  type SupplierDetail,
  type SupplierFamily,
  type SupplierListQuery,
  type UpdateSupplierRequest,
} from "@ghar/contracts";
import type { z } from "zod";
import { toQueryString } from "@/features/customers/api/customers-api";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * Supplier endpoints for one family (orchestrator-owned contract: packages/contracts/src/suppliers.ts).
 * Every path is `SUPPLIER_FAMILY_BASE[family]` plus a route from SUPPLIER_ROUTES; a family's screens never
 * call another family's base. Bodies are validated with the contract schemas before sending.
 */

export const SUPPLIER_PAGE_SIZE = 25;

export type SupplierPage = z.output<typeof supplierListResultSchema>;
export interface GstVerificationBody {
  expectedVersion: number;
  verified: boolean;
  reason: string;
}

export function createSuppliersApi(client: ApiClient, family: SupplierFamily) {
  const base = SUPPLIER_FAMILY_BASE[family];
  const one = (supplierId: string) => `${base}/${encodeURIComponent(supplierId)}`;
  return {
    /** GET B [M.view]. `total` is the server's count. */
    list(query: SupplierListQuery, signal?: AbortSignal): Promise<SupplierPage> {
      return client.get(
        `${base}${toQueryString({
          page: query.page,
          pageSize: query.pageSize,
          q: query.q,
          category: query.category,
          gstVerification: query.gstVerification,
          includeArchived: query.includeArchived ? "true" : "false",
          sort: query.sort,
        })}`,
        supplierListResultSchema,
        { signal },
      );
    },

    /** GET B/:id [M.view]. 404 covers missing, other-family and out-of-scope ids. */
    get(supplierId: string, signal?: AbortSignal): Promise<SupplierDetail> {
      return client.get(one(supplierId), supplierDetailSchema, { signal });
    },

    /** POST B [M.create]. */
    create(body: CreateSupplierRequest): Promise<SupplierDetail> {
      return client.post(base, createSupplierRequestSchema.parse(body), supplierDetailSchema);
    },

    /** PATCH B/:id [M.edit]. Send only the changed fields plus expectedVersion. */
    update(supplierId: string, body: UpdateSupplierRequest): Promise<SupplierDetail> {
      return client.request(one(supplierId), {
        method: "PATCH",
        body: updateSupplierRequestSchema.parse(body),
        schema: supplierDetailSchema,
      });
    },

    /** POST B/:id/archive [M.delete]. */
    archive(supplierId: string, reason: string): Promise<SupplierDetail> {
      return client.post(
        `${one(supplierId)}/archive`,
        archiveSupplierRequestSchema.parse({ reason }),
        supplierDetailSchema,
      );
    },

    /** POST B/:id/restore [M.delete]. */
    restore(supplierId: string, reason: string): Promise<SupplierDetail> {
      return client.post(
        `${one(supplierId)}/restore`,
        restoreSupplierRequestSchema.parse({ reason }),
        supplierDetailSchema,
      );
    },

    /** POST B/:id/gst-verification [M.approve]. `verified: false` withdraws a verification. */
    verifyGst(supplierId: string, body: GstVerificationBody): Promise<SupplierDetail> {
      return client.post(
        `${one(supplierId)}/gst-verification`,
        supplierGstVerificationRequestSchema.parse(body),
        supplierDetailSchema,
      );
    },
  };
}

export type SuppliersApi = ReturnType<typeof createSuppliersApi>;

/** The shared client, one API object per family. */
export const suppliersApi: Record<SupplierFamily, SuppliersApi> = {
  hotel: createSuppliersApi(apiClient, "hotel"),
  transport: createSuppliersApi(apiClient, "transport"),
  other: createSuppliersApi(apiClient, "other"),
};
