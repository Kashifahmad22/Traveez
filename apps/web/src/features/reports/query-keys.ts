/** TanStack Query keys for ANL-001. Prefix ["reports"] covers both screens. */
export const reportKeys = {
  performance: (from: string, to: string) => ["reports", "performance", from, to] as const,
  employeePerformance: (employeeId: string, from: string, to: string) =>
    ["reports", "employee-performance", employeeId, from, to] as const,
};
