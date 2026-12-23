import type { FinanceExportQuery, FinanceRegister } from "@ghar/contracts";
import { toQueryString } from "@/features/customers/api/customers-api";
import type { ApiClient, DownloadedFile } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * FIN-005 accountant exports (orchestrator-owned contract: packages/contracts/src/finance-exports.ts, D-093).
 * The server builds each CSV and names the file; this only saves what it returns.
 */
export function createFinanceExportsApi(client: ApiClient) {
  return {
    /** GET /finance/exports/:register?from&to [finance.export + the register's sensitive key]. */
    download(
      register: FinanceRegister,
      query: FinanceExportQuery,
      signal?: AbortSignal,
    ): Promise<DownloadedFile> {
      return client.getFile(
        `/finance/exports/${register}${toQueryString({ from: query.from, to: query.to })}`,
        { expectedType: "text/csv", signal },
      );
    },
  };
}

export type FinanceExportsApi = ReturnType<typeof createFinanceExportsApi>;
export const financeExportsApi: FinanceExportsApi = createFinanceExportsApi(apiClient);
