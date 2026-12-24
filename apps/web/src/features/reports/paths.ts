/** ANL-001 screens (D-097). Nav item "Team performance" under "Reports"; the detail page is its child. */
export const PERFORMANCE_PATH = "/reports/performance";

export function performanceDetailPath(employeeId: string): string {
  return `${PERFORMANCE_PATH}/${encodeURIComponent(employeeId)}`;
}
