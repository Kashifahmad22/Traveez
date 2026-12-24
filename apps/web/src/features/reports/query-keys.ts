/** TanStack Query keys for ANL-001 and ANL-002. Prefix ["reports"] covers every report screen. */
export const reportKeys = {
  performance: (from: string, to: string) => ["reports", "performance", from, to] as const,
  employeePerformance: (employeeId: string, from: string, to: string) =>
    ["reports", "employee-performance", employeeId, from, to] as const,
  businessSummary: (from: string, to: string) => ["reports", "business-summary", from, to] as const,
};
