import {
  employeePerformanceListSchema,
  employeePerformanceSchema,
  performanceQuerySchema,
  type PerformanceQuery,
} from "@ghar/contracts";
import { toQueryString } from "@/features/customers/api/customers-api";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * ANL-001 employee performance (orchestrator-owned contract: packages/contracts/src/reports.ts, D-097).
 * Reads only. The server computes every figure; this module only builds the URL and validates the response.
 */
export function createPerformanceApi(client: ApiClient) {
  return {
    /** GET /reports/employee-performance?from&to [reports.view]. */
    list(query: PerformanceQuery, signal?: AbortSignal) {
      const { from, to } = performanceQuerySchema.parse(query);
      return client.get(
        `/reports/employee-performance${toQueryString({ from, to })}`,
        employeePerformanceListSchema,
        { signal },
      );
    },
    /** GET /employees/:id/performance?from&to [reports.view]. Out of scope answers 404. */
    detail(employeeId: string, query: PerformanceQuery, signal?: AbortSignal) {
      const { from, to } = performanceQuerySchema.parse(query);
      return client.get(
        `/employees/${encodeURIComponent(employeeId)}/performance${toQueryString({ from, to })}`,
        employeePerformanceSchema,
        { signal },
      );
    },
  };
}

export type PerformanceApi = ReturnType<typeof createPerformanceApi>;
export const performanceApi: PerformanceApi = createPerformanceApi(apiClient);
