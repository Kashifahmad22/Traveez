import {
  businessSummarySchema,
  performanceQuerySchema,
  type PerformanceQuery,
} from "@ghar/contracts";
import { toQueryString } from "@/features/customers/api/customers-api";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * ANL-002 business summary (orchestrator-owned contract: packages/contracts/src/business-summary.ts, D-098).
 * Reads only. The server computes every figure, including the total row; this module builds the URL and
 * validates the response.
 */
export function createBusinessSummaryApi(client: ApiClient) {
  return {
    /** GET /reports/business-summary?from&to [reports.view at department or all scope]. */
    get(query: PerformanceQuery, signal?: AbortSignal) {
      const { from, to } = performanceQuerySchema.parse(query);
      return client.get(
        `/reports/business-summary${toQueryString({ from, to })}`,
        businessSummarySchema,
        { signal },
      );
    },
  };
}

export type BusinessSummaryApi = ReturnType<typeof createBusinessSummaryApi>;
export const businessSummaryApi: BusinessSummaryApi = createBusinessSummaryApi(apiClient);
