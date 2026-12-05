/**
 * Authorization contracts (docs/EMPLOYEE_ACCESS_AND_DATA_ISOLATION.md §4–§10, D-020).
 * Per-employee grants are authoritative; templates are copied presets.
 */
import { z } from "zod";
import { idSchema, instantSchema } from "./common.js";
import { bpsSchema } from "./money.js";
import {
  actionSchema,
  isValidModuleAction,
  moduleSchema,
  scopeSchema,
  sensitivePermissionSchema,
  type Action,
  type Module,
  type Scope,
  type SensitivePermission,
} from "./permissions.js";

// ---- Grants ----------------------------------------------------------------

/** One module.action grant with its record scope. */
export const permissionGrantSchema = z
  .strictObject({
    module: moduleSchema,
    action: actionSchema,
    scope: scopeSchema,
  })
  .refine((g) => isValidModuleAction(g.module, g.action), {
    error: "This action does not exist for this module",
    path: ["action"],
  });
export type PermissionGrant = z.infer<typeof permissionGrantSchema>;

/** List of grants: at most one grant per module.action. */
export const permissionGrantListSchema = z
  .array(permissionGrantSchema)
  .max(200)
  .superRefine((grants, ctx) => {
    const seen = new Set<string>();
    grants.forEach((g, i) => {
      const key = `${g.module}.${g.action}`;
      if (seen.has(key)) {
        ctx.addIssue({ code: "custom", path: [i], message: `Duplicate grant for ${key}` });
      }
      seen.add(key);
    });
  });

export const sensitivePermissionListSchema = z
  .array(sensitivePermissionSchema)
  .max(8)
  .refine((list) => new Set(list).size === list.length, {
    error: "Duplicate sensitive permission",
  });

/** Maximum discount an employee may apply without approval. 0..100% in basis points. */
export const maxDiscountBpsSchema = bpsSchema.max(10_000);

// ---- Departments -----------------------------------------------------------

export const departmentSchema = z.strictObject({
  id: idSchema,
  name: z.string().min(1).max(100),
  code: z.string().min(1).max(32),
  isSystem: z.boolean(),
  archived: z.boolean(),
});
export type Department = z.infer<typeof departmentSchema>;

export const departmentMembershipSchema = z.strictObject({
  departmentId: idSchema,
  departmentName: z.string().min(1).max(100),
  isPrimary: z.boolean(),
});
export type DepartmentMembership = z.infer<typeof departmentMembershipSchema>;

const reasonSchema = z
  .string()
  .trim()
  .min(5, { error: "Please give a reason (min 5 characters)" })
  .max(500);

export const updateDepartmentMembershipsRequestSchema = z
  .strictObject({
    primaryDepartmentId: idSchema,
    additionalDepartmentIds: z.array(idSchema).max(20),
    reason: reasonSchema,
  })
  .refine((r) => !r.additionalDepartmentIds.includes(r.primaryDepartmentId), {
    error: "Primary department must not also be listed as additional",
    path: ["additionalDepartmentIds"],
  })
  .refine((r) => new Set(r.additionalDepartmentIds).size === r.additionalDepartmentIds.length, {
    error: "Duplicate department",
    path: ["additionalDepartmentIds"],
  });

// ---- Resource scopes & assignments ----------------------------------------

export const RESOURCE_TYPES = [
  "CUSTOMER",
  "ENQUIRY",
  "HOTEL",
  "TRANSPORT_VENDOR",
  "SUPPLIER",
  "BOOKING",
  "ITINERARY",
  "QUOTATION",
] as const;
export const resourceTypeSchema = z.enum(RESOURCE_TYPES);
export type ResourceType = z.infer<typeof resourceTypeSchema>;

/** Which permission module governs assignment of each resource type (`<module>.assign`). */
export const RESOURCE_TYPE_MODULE = {
  CUSTOMER: "customers",
  ENQUIRY: "enquiries",
  HOTEL: "hotels",
  TRANSPORT_VENDOR: "transport",
  SUPPLIER: "suppliers",
  BOOKING: "bookings",
  ITINERARY: "itineraries",
  QUOTATION: "quotations",
} as const satisfies Record<ResourceType, Module>;

export const assignmentRoleSchema = z.enum(["PRIMARY", "SECONDARY", "OPS"]);

export const resourceAssignmentSchema = z.strictObject({
  id: idSchema,
  resourceType: resourceTypeSchema,
  resourceId: idSchema,
  employeeId: idSchema,
  role: assignmentRoleSchema,
  assignedById: idSchema,
  assignedAt: instantSchema,
  unassignedAt: instantSchema.nullable(),
});
export type ResourceAssignment = z.infer<typeof resourceAssignmentSchema>;

export const createAssignmentRequestSchema = z.strictObject({
  resourceType: resourceTypeSchema,
  resourceId: idSchema,
  employeeId: idSchema,
  role: assignmentRoleSchema.default("PRIMARY"),
  reason: reasonSchema.optional(),
});

export const bulkTransferAssignmentsRequestSchema = z
  .strictObject({
    fromEmployeeId: idSchema,
    toEmployeeId: idSchema,
    resourceTypes: z.array(resourceTypeSchema).min(1),
    reason: reasonSchema,
  })
  .refine((r) => r.fromEmployeeId !== r.toEmployeeId, {
    error: "Source and target employee must differ",
    path: ["toEmployeeId"],
  });

/**
 * A resolved record scope as the server applies it to queries. This is not accepted from
 * clients: it is built server-side from grants and exposed for diagnostics and tests only.
 */
export const resolvedScopeSchema = z.strictObject({
  module: moduleSchema,
  action: actionSchema,
  scope: scopeSchema,
  employeeId: idSchema,
  departmentIds: z.array(idSchema),
});

// ---- Employee access configuration ----------------------------------------

/** GET /employees/{id}/access */
export const employeeAccessConfigSchema = z.strictObject({
  employeeId: idSchema,
  isOwner: z.boolean(),
  grants: permissionGrantListSchema,
  sensitive: sensitivePermissionListSchema,
  maxDiscountBps: maxDiscountBpsSchema,
  templateAppliedId: idSchema.nullable(),
  permissionsVersion: z.number().int().min(0),
  updatedAt: instantSchema,
  updatedById: idSchema.nullable(),
});
export type EmployeeAccessConfig = z.infer<typeof employeeAccessConfigSchema>;

/** PUT /employees/{id}/access (full replacement; optimistic concurrency via expectedPermissionsVersion). */
export const updateEmployeeAccessRequestSchema = z.strictObject({
  grants: permissionGrantListSchema,
  sensitive: sensitivePermissionListSchema,
  maxDiscountBps: maxDiscountBpsSchema,
  expectedPermissionsVersion: z.number().int().min(0),
  reason: reasonSchema,
});
export type UpdateEmployeeAccessRequest = z.infer<typeof updateEmployeeAccessRequestSchema>;

export const applyTemplateRequestSchema = z.strictObject({
  templateId: idSchema,
  expectedPermissionsVersion: z.number().int().min(0),
  reason: reasonSchema,
});

export const copyAccessFromRequestSchema = z.strictObject({
  sourceEmployeeId: idSchema,
  expectedPermissionsVersion: z.number().int().min(0),
  reason: reasonSchema,
});

export const permissionTemplateSchema = z.strictObject({
  id: idSchema,
  name: z.string().min(1).max(100),
  description: z.string().max(500),
  grants: permissionGrantListSchema,
  sensitive: sensitivePermissionListSchema,
  maxDiscountBps: maxDiscountBpsSchema,
});

// ---- Permission changes (audit diff, UI diff preview) ---------------------

export const permissionChangeSchema = z.strictObject({
  added: z.array(permissionGrantSchema),
  removed: z.array(permissionGrantSchema),
  scopeChanged: z.array(
    z.strictObject({
      module: moduleSchema,
      action: actionSchema,
      from: scopeSchema,
      to: scopeSchema,
    }),
  ),
  sensitiveAdded: z.array(sensitivePermissionSchema),
  sensitiveRemoved: z.array(sensitivePermissionSchema),
  maxDiscountBps: z
    .strictObject({ from: maxDiscountBpsSchema, to: maxDiscountBpsSchema })
    .nullable(),
});
export type PermissionChange = z.infer<typeof permissionChangeSchema>;

interface AccessSnapshot {
  grants: readonly { module: Module; action: Action; scope: Scope }[];
  sensitive: readonly SensitivePermission[];
  maxDiscountBps: number;
}

/**
 * Pure diff of two access configurations. Used by the UI diff preview before saving
 * and by the API when writing the AuditLog `before/after` summary. Output is sorted for stability.
 */
export function diffAccess(before: AccessSnapshot, after: AccessSnapshot): PermissionChange {
  const key = (g: { module: string; action: string }) => `${g.module}.${g.action}`;
  const beforeMap = new Map(before.grants.map((g) => [key(g), g]));
  const afterMap = new Map(after.grants.map((g) => [key(g), g]));
  const byKey = (a: { module: string; action: string }, b: { module: string; action: string }) =>
    key(a).localeCompare(key(b));

  const added = [...afterMap.entries()]
    .filter(([k]) => !beforeMap.has(k))
    .map(([, g]) => ({ ...g }))
    .sort(byKey);
  const removed = [...beforeMap.entries()]
    .filter(([k]) => !afterMap.has(k))
    .map(([, g]) => ({ ...g }))
    .sort(byKey);
  const scopeChanged = [...afterMap.entries()]
    .flatMap(([k, g]) => {
      const prev = beforeMap.get(k);
      return prev && prev.scope !== g.scope
        ? [{ module: g.module, action: g.action, from: prev.scope, to: g.scope }]
        : [];
    })
    .sort(byKey);

  const bS = new Set(before.sensitive);
  const aS = new Set(after.sensitive);
  return {
    added,
    removed,
    scopeChanged,
    sensitiveAdded: [...aS].filter((s) => !bS.has(s)).sort(),
    sensitiveRemoved: [...bS].filter((s) => !aS.has(s)).sort(),
    maxDiscountBps:
      before.maxDiscountBps === after.maxDiscountBps
        ? null
        : { from: before.maxDiscountBps, to: after.maxDiscountBps },
  };
}

export function isEmptyChange(c: PermissionChange): boolean {
  return (
    c.added.length === 0 &&
    c.removed.length === 0 &&
    c.scopeChanged.length === 0 &&
    c.sensitiveAdded.length === 0 &&
    c.sensitiveRemoved.length === 0 &&
    c.maxDiscountBps === null
  );
}
