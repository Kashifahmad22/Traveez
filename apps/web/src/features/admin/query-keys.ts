/**
 * TanStack Query keys for the admin area. Prefix invalidation works: ["admin","employees"] covers
 * every list query, and ["admin","employee", id] is a separate key (singular) for one record.
 */
export const adminKeys = {
  employees: (query: object) => ["admin", "employees", query] as const,
  employee: (employeeId: string) => ["admin", "employee", employeeId] as const,
  activation: (employeeId: string) => ["admin", "activation", employeeId] as const,
  access: (employeeId: string) => ["admin", "access", employeeId] as const,
  templates: ["admin", "templates"] as const,
  departments: (includeArchived: boolean) => ["admin", "departments", includeArchived] as const,
};
