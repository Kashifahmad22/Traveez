import { dashboardSummarySchema, type DashboardSummary } from "@ghar/contracts";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * FE-003 dashboard endpoint (D-059). Path and schema checked against
 * apps/api/src/dashboard/dashboard.controller.ts (@Requires("dashboard.view")).
 */
export function createDashboardApi(client: ApiClient) {
  return {
    /** GET /dashboard/summary: dashboard.view. Sections the caller may not see are absent. */
    getSummary(signal?: AbortSignal): Promise<DashboardSummary> {
      return client.get("/dashboard/summary", dashboardSummarySchema, { signal });
    },
  };
}

export type DashboardApi = ReturnType<typeof createDashboardApi>;

export const dashboardApi: DashboardApi = createDashboardApi(apiClient);
