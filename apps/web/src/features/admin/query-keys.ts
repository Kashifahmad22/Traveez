/**
 * TanStack Query keys for the admin area. Prefix invalidation works: ["admin","employees"] covers
 * every list query, and ["admin","employee", id] is a separate key (singular) for one record.
 */
export const adminKeys = {
  employees: (query: object) => ["admin", "employees", query] as const,
  employee: (employeeId: string) => ["admin", "employee", employeeId] as const,
  activation: (employeeId: string) => ["admin", "activation", employeeId] as const,
  access: (employeeId: string) => ["admin", "access", employeeId] as const,
  /** CRM handover preview for one employee (CRM-6). */
  crmHandover: (employeeId: string) => ["admin", "crm-handover", employeeId] as const,
  templates: ["admin", "templates"] as const,
  template: (templateId: string) => ["admin", "template", templateId] as const,
  departments: (includeArchived: boolean) => ["admin", "departments", includeArchived] as const,
  departmentMembers: (departmentId: string, page: number) =>
    ["admin", "department-members", departmentId, page] as const,
  membershipHistory: (employeeId: string) => ["admin", "membership-history", employeeId] as const,
  assignments: (employeeId: string, filters: object) =>
    ["admin", "assignments", employeeId, filters] as const,
  /** Prefix for every assignment list (invalidate after an assignment change). */
  assignmentsAll: ["admin", "assignments"] as const,
  audit: (query: object) => ["admin", "audit", query] as const,
  /** Owner-only access review for one employee. */
  accessReview: (employeeId: string) => ["admin", "access-review", employeeId] as const,
  /** Prefix for every access review (invalidate after any access change that may affect a review). */
  accessReviews: ["admin", "access-review"] as const,
};
