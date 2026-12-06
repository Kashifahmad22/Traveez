import {
  type CurrentUser,
  type Module,
  type PermissionKey,
  RESOURCE_TYPE_MODULE,
  RESOURCE_TYPES,
  type ResourceType,
  hasPermission,
  permissionKey,
  scopeFor,
} from "@ghar/contracts";
import { ApiError } from "@/lib/api/errors";
import { FORBIDDEN_CHANGE_MESSAGE, mutationErrorMessage } from "../api-messages";
import { MODULE_LABELS } from "../access/access-model";

/**
 * Pure model for the Assignments tab (orchestrator-owned rules, D-049/D-050). The API decides every
 * check; the helpers here only decide what to show and which copy to use for a failure.
 */

export const ASSIGNMENTS_EXPLAINER =
  "Assignments decide which records someone works on. They do not give access to a module; that comes only from the Access tab.";

export const RESOURCE_TYPE_LABELS: Record<ResourceType, string> = {
  CUSTOMER: "Customer",
  ENQUIRY: "Enquiry",
  HOTEL: "Hotel",
  TRANSPORT_VENDOR: "Transport vendor",
  SUPPLIER: "Supplier",
  BOOKING: "Booking",
  ITINERARY: "Itinerary",
  QUOTATION: "Quotation",
};

/** Assignment roles as the contract defines them (assignmentRoleSchema). */
export type AssignmentRole = "PRIMARY" | "SECONDARY" | "OPS";

export const ROLE_LABELS: Record<AssignmentRole, string> = {
  PRIMARY: "Primary",
  SECONDARY: "Secondary",
  OPS: "Operations",
};

/** Resource types in registry order, for the filter and bulk-transfer lists. */
export const ALL_RESOURCE_TYPES: readonly ResourceType[] = RESOURCE_TYPES;

export function moduleOf(type: ResourceType): Module {
  return RESOURCE_TYPE_MODULE[type];
}

/** `<module>.assign` for the resource type's module (D-049). */
export function assignKeyOf(type: ResourceType): PermissionKey {
  return permissionKey(RESOURCE_TYPE_MODULE[type], "assign");
}

/** Cosmetic: may the viewer end or transfer assignments of this type? */
export function canManageType(user: CurrentUser, type: ResourceType): boolean {
  return hasPermission(user, assignKeyOf(type));
}

/** Types the viewer may bulk-transfer: `<module>.assign` at scope all (D-050). */
export function bulkTransferableTypes(user: CurrentUser): ResourceType[] {
  return ALL_RESOURCE_TYPES.filter((type) => scopeFor(user, assignKeyOf(type)) === "all");
}

/** Display label of the permission module that governs a resource type. */
export function moduleLabelOf(type: ResourceType): string {
  return MODULE_LABELS[RESOURCE_TYPE_MODULE[type]];
}

interface AssignmentErrorContext {
  assigneeName: string;
  /** One type for a single assignment; every selected type for a bulk transfer. */
  resourceTypes: readonly ResourceType[];
}

/** "Customers" or "Customers, Enquiries" for the modules behind the selected types, without duplicates. */
function moduleLabelsOf(types: readonly ResourceType[]): string {
  return [...new Set(types.map(moduleLabelOf))].join(", ");
}

/**
 * Copy for a failed assignment change. Field codes from the API are matched first; then the 403 and 404
 * cases; anything else falls back to the shared mutation copy, so server text is not shown blindly.
 */
export function assignmentErrorMessage(error: unknown, context: AssignmentErrorContext): string {
  if (error instanceof ApiError) {
    const codes = new Set(error.fieldErrors.map((field) => field.code));
    if (codes.has("assignee_lacks_module")) {
      const modules = moduleLabelsOf(context.resourceTypes);
      const need =
        context.resourceTypes.length > 1
          ? `view access to one of these modules (${modules})`
          : `${modules} view access`;
      return `${context.assigneeName} needs ${need} before records can be assigned to them. Grant it on the Access tab first.`;
    }
    if (codes.has("already_assigned")) return "Already assigned to this employee.";
    if (codes.has("invalid_assignee")) return "This employee cannot receive assignments.";
    if (error.status === 403) {
      return error.requiredPermission
        ? `You need ${error.requiredPermission} to manage these assignments.`
        : FORBIDDEN_CHANGE_MESSAGE;
    }
    if (error.status === 404) return "Not found or no access.";
  }
  return mutationErrorMessage(error);
}

/** Query-string value of the "include ended" flag, as the admin API expects it. */
export function includeEndedParam(includeEnded: boolean): "true" | "false" {
  return includeEnded ? "true" : "false";
}
