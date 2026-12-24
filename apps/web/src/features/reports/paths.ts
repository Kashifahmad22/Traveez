/** ANL-001 screens (D-097). Nav item "Team performance" under "Reports"; the detail page is its child. */
export const PERFORMANCE_PATH = "/reports/performance";

/** ANL-002 business summary (D-098). Nav item "Business summary" under "Reports"; department or all scope. */
export const BUSINESS_PATH = "/reports/business";

export function performanceDetailPath(employeeId: string): string {
  return `${PERFORMANCE_PATH}/${encodeURIComponent(employeeId)}`;
}
