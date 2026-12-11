import {
  accessPreviewRequestSchema,
  accessPreviewResponseSchema,
  accessReviewSchema,
  activationStatusSchema,
  applyTemplateWithModeRequestSchema,
  archiveDepartmentRequestSchema,
  assignmentListQuerySchema,
  assignmentWithNamesSchema,
  auditEventSchema,
  auditQuerySchema,
  bulkTransferAssignmentsRequestSchema,
  bulkTransferResponseSchema,
  copyAccessFromRequestSchema,
  createAssignmentRequestSchema,
  crmHandoverPreviewSchema,
  crmHandoverRequestSchema,
  crmHandoverResultSchema,
  createDepartmentRequestSchema,
  cursorResultSchema,
  deactivateEmployeeRequestSchema,
  departmentMembershipSchema,
  departmentMembersPageSchema,
  departmentSchema,
  employeeAccessConfigSchema,
  employeeDetailSchema,
  employeeListQuerySchema,
  employeeSummarySchema,
  endAssignmentRequestSchema,
  inviteEmployeeRequestSchema,
  inviteEmployeeResponseSchema,
  markAccessReviewedRequestSchema,
  membershipHistoryEntrySchema,
  okResponseSchema,
  pageQuerySchema,
  pageResultSchema,
  permissionTemplateDetailSchema,
  reactivateEmployeeRequestSchema,
  reactivateEmployeeResponseSchema,
  reapplyTemplateRequestSchema,
  reapplyTemplateResponseSchema,
  transferAssignmentRequestSchema,
  updateDepartmentMembershipsRequestSchema,
  updateDepartmentRequestSchema,
  updateEmployeeAccessRequestSchema,
  updateEmployeeProfileRequestSchema,
  upsertPermissionTemplateRequestSchema,
  type ResourceType,
} from "@ghar/contracts";
import { z } from "zod";
import type { ApiClient, HttpMethod } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * FE-002 admin endpoints (orchestrator-owned). Every path, method, request schema and response schema
 * below was checked against the NestJS controllers and services on main (688c5f7):
 *   apps/api/src/employees/{directory,employees}.controller.ts
 *   apps/api/src/departments/departments.controller.ts
 *   apps/api/src/access-admin/access-admin.controller.ts
 *   apps/api/src/assignments/assignments.controller.ts
 *   apps/api/src/audit-logs/audit-logs.controller.ts
 *   apps/api/src/access-review/access-review.controller.ts
 * Where the contracts name no response schema, the schema here is the one the service itself parses
 * with (noted per call). Do not add endpoints that are not in that list.
 *
 * Request bodies are validated with the contract schema before sending, so a bug in a form surfaces
 * as a client-side error instead of a server round trip. The server validates again.
 */

export type In<S extends z.ZodType> = z.input<S>;
type Out<S extends z.ZodType> = z.output<S>;

const employeePageSchema = pageResultSchema(employeeSummarySchema);
const auditPageSchema = cursorResultSchema(auditEventSchema);
const departmentListSchema = z.array(departmentSchema);
const membershipListSchema = z.array(departmentMembershipSchema);
const membershipHistorySchema = z.array(membershipHistoryEntrySchema);
const templateListSchema = z.array(permissionTemplateDetailSchema);
const assignmentListSchema = z.array(assignmentWithNamesSchema);

/** Flat query string from a validated query object; undefined values are skipped. */
export function toQuery(params: Record<string, string | number | boolean | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : "";
}

function id(value: string): string {
  // Ids are UUIDs; encoding keeps a malformed value from changing the path.
  return encodeURIComponent(value);
}

export function createAdminApi(client: ApiClient) {
  function send<Req extends z.ZodType, Res extends z.ZodType>(
    method: HttpMethod,
    path: string,
    requestSchema: Req,
    body: In<Req>,
    responseSchema: Res,
  ): Promise<Out<Res>> {
    const parsed = requestSchema.parse(body);
    return client.request(path, { method, body: parsed, schema: responseSchema });
  }

  return {
    // ---- Employees (directory.controller.ts, employees.controller.ts) -------------------------
    /** GET /employees — employees.view; server-side page, search (q), status and department filters. */
    listEmployees(query: In<typeof employeeListQuerySchema>, signal?: AbortSignal) {
      const q = employeeListQuerySchema.parse(query);
      return client.get(
        `/employees${toQuery({
          page: q.page,
          pageSize: q.pageSize,
          status: q.status,
          departmentId: q.departmentId,
          q: q.q,
        })}`,
        employeePageSchema,
        { signal },
      );
    },
    /** GET /employees/:id — employees.view (404 outside scope). */
    getEmployee(employeeId: string, signal?: AbortSignal) {
      return client.get(`/employees/${id(employeeId)}`, employeeDetailSchema, { signal });
    },
    /** GET /employees/:id/activation — employees.view. */
    getActivation(employeeId: string, signal?: AbortSignal) {
      return client.get(`/employees/${id(employeeId)}/activation`, activationStatusSchema, {
        signal,
      });
    },
    /** PATCH /employees/:id — employees.edit. Returns the updated detail. */
    updateProfile(employeeId: string, body: In<typeof updateEmployeeProfileRequestSchema>) {
      return send(
        "PATCH",
        `/employees/${id(employeeId)}`,
        updateEmployeeProfileRequestSchema,
        body,
        employeeDetailSchema,
      );
    },
    /** POST /employees/invite — employees.create. Response carries a one-time activation link. */
    invite(body: In<typeof inviteEmployeeRequestSchema>) {
      return send(
        "POST",
        "/employees/invite",
        inviteEmployeeRequestSchema,
        body,
        inviteEmployeeResponseSchema,
      );
    },
    /** POST /employees/:id/invitation/reissue — employees.create; INVITED employees only. */
    reissueInvitation(employeeId: string) {
      return client.request(`/employees/${id(employeeId)}/invitation/reissue`, {
        method: "POST",
        schema: inviteEmployeeResponseSchema, // service returns { employeeId, userId, activationUrl, activationExpiresAt }
      });
    },
    /**
     * GET /employees/:id/crm-handover — employees.view (CRM-6). Counts of what the employee still owns or has
     * open; only the types the caller may move are present in the answer.
     */
    getCrmHandoverPreview(employeeId: string, signal?: AbortSignal) {
      return client.get(`/employees/${id(employeeId)}/crm-handover`, crmHandoverPreviewSchema, {
        signal,
      });
    },
    /**
     * POST /employees/:id/crm-handover — employees.edit (CRM-6). One target per type; customers, enquiries and
     * tasks move in one transaction. The server answers 422 for a bad target or an assignee who cannot see a
     * linked record; nothing moves in that case.
     */
    handOverCrm(employeeId: string, body: In<typeof crmHandoverRequestSchema>) {
      return send(
        "POST",
        `/employees/${id(employeeId)}/crm-handover`,
        crmHandoverRequestSchema,
        body,
        crmHandoverResultSchema,
      );
    },
    /** POST /employees/:id/deactivate — employees.edit; never the owner or yourself. */
    deactivate(employeeId: string, body: In<typeof deactivateEmployeeRequestSchema>) {
      return send(
        "POST",
        `/employees/${id(employeeId)}/deactivate`,
        deactivateEmployeeRequestSchema,
        body,
        okResponseSchema,
      );
    },
    /** POST /employees/:id/reactivate — employees.edit; may return a fresh activation link. */
    reactivate(employeeId: string, body: In<typeof reactivateEmployeeRequestSchema>) {
      return send(
        "POST",
        `/employees/${id(employeeId)}/reactivate`,
        reactivateEmployeeRequestSchema,
        body,
        reactivateEmployeeResponseSchema,
      );
    },

    // ---- Access (employees.controller.ts, access-admin.controller.ts) ------------------------
    /** GET /employees/:id/access — employees.view. */
    getAccess(employeeId: string, signal?: AbortSignal) {
      return client.get(`/employees/${id(employeeId)}/access`, employeeAccessConfigSchema, {
        signal,
      });
    },
    /**
     * PUT /employees/:id/access — employees.edit. Full replacement with expectedPermissionsVersion.
     * 409 VERSION_CONFLICT when someone else saved first; a bare 403 when the change exceeds the
     * caller's delegation (call previewAccess first to get the reasons).
     */
    updateAccess(employeeId: string, body: In<typeof updateEmployeeAccessRequestSchema>) {
      return send(
        "PUT",
        `/employees/${id(employeeId)}/access`,
        updateEmployeeAccessRequestSchema,
        body,
        employeeAccessConfigSchema,
      );
    },
    /** POST /employees/:id/access/preview — employees.edit. Read-only: diff, delegation violations. */
    previewAccess(employeeId: string, body: In<typeof accessPreviewRequestSchema>) {
      return send(
        "POST",
        `/employees/${id(employeeId)}/access/preview`,
        accessPreviewRequestSchema,
        body,
        accessPreviewResponseSchema,
      );
    },
    /** POST /employees/:id/access/apply-template — employees.edit; mode merge (default) or replace. */
    applyTemplate(employeeId: string, body: In<typeof applyTemplateWithModeRequestSchema>) {
      return send(
        "POST",
        `/employees/${id(employeeId)}/access/apply-template`,
        applyTemplateWithModeRequestSchema,
        body,
        employeeAccessConfigSchema,
      );
    },
    /** POST /employees/:id/access/copy-from — employees.edit. Replaces access with the source's. */
    copyAccessFrom(employeeId: string, body: In<typeof copyAccessFromRequestSchema>) {
      return send(
        "POST",
        `/employees/${id(employeeId)}/access/copy-from`,
        copyAccessFromRequestSchema,
        body,
        employeeAccessConfigSchema,
      );
    },

    // ---- Templates (access-admin.controller.ts) ----------------------------------------------
    /** GET /permission-templates — employees.view. */
    listTemplates(signal?: AbortSignal) {
      return client.get("/permission-templates", templateListSchema, { signal });
    },
    /** GET /permission-templates/:id — employees.view. */
    getTemplate(templateId: string, signal?: AbortSignal) {
      return client.get(`/permission-templates/${id(templateId)}`, permissionTemplateDetailSchema, {
        signal,
      });
    },
    /** POST /permission-templates — owner only (D-046). */
    createTemplate(body: In<typeof upsertPermissionTemplateRequestSchema>) {
      return send(
        "POST",
        "/permission-templates",
        upsertPermissionTemplateRequestSchema,
        body,
        permissionTemplateDetailSchema,
      );
    },
    /** PUT /permission-templates/:id — owner only (D-046). Does not change anyone's access. */
    updateTemplate(templateId: string, body: In<typeof upsertPermissionTemplateRequestSchema>) {
      return send(
        "PUT",
        `/permission-templates/${id(templateId)}`,
        upsertPermissionTemplateRequestSchema,
        body,
        permissionTemplateDetailSchema,
      );
    },
    /** POST /permission-templates/:id/reapply — employees.edit; per-employee outcomes. */
    reapplyTemplate(templateId: string, body: In<typeof reapplyTemplateRequestSchema>) {
      return send(
        "POST",
        `/permission-templates/${id(templateId)}/reapply`,
        reapplyTemplateRequestSchema,
        body,
        reapplyTemplateResponseSchema,
      );
    },

    // ---- Departments (departments.controller.ts, access-admin.controller.ts) -----------------
    /** GET /departments — employees.view. Not paginated by the API (small org-wide list). */
    listDepartments(includeArchived: boolean, signal?: AbortSignal) {
      return client.get(
        `/departments${toQuery({ includeArchived: includeArchived ? "true" : "false" })}`,
        departmentListSchema,
        { signal },
      );
    },
    /** POST /departments — employees.create at scope all (D-050). */
    createDepartment(body: In<typeof createDepartmentRequestSchema>) {
      return send("POST", "/departments", createDepartmentRequestSchema, body, departmentSchema);
    },
    /** PATCH /departments/:id — employees.edit at scope all. */
    updateDepartment(departmentId: string, body: In<typeof updateDepartmentRequestSchema>) {
      return send(
        "PATCH",
        `/departments/${id(departmentId)}`,
        updateDepartmentRequestSchema,
        body,
        departmentSchema,
      );
    },
    /** POST /departments/:id/archive — employees.edit at scope all. */
    archiveDepartment(departmentId: string, body: In<typeof archiveDepartmentRequestSchema>) {
      return send(
        "POST",
        `/departments/${id(departmentId)}/archive`,
        archiveDepartmentRequestSchema,
        body,
        departmentSchema,
      );
    },
    /** GET /departments/:id/members — employees.view; paginated, total within scope. */
    listDepartmentMembers(
      departmentId: string,
      query: In<typeof pageQuerySchema>,
      signal?: AbortSignal,
    ) {
      const q = pageQuerySchema.parse(query);
      return client.get(
        `/departments/${id(departmentId)}/members${toQuery({ page: q.page, pageSize: q.pageSize })}`,
        departmentMembersPageSchema,
        { signal },
      );
    },
    /** PUT /employees/:id/departments — employees.edit. Service returns the new memberships. */
    setMemberships(employeeId: string, body: In<typeof updateDepartmentMembershipsRequestSchema>) {
      return send(
        "PUT",
        `/employees/${id(employeeId)}/departments`,
        updateDepartmentMembershipsRequestSchema,
        body,
        membershipListSchema,
      );
    },
    /** GET /employees/:id/departments/history — employees.view; from the audit log. */
    membershipHistory(employeeId: string, signal?: AbortSignal) {
      return client.get(
        `/employees/${id(employeeId)}/departments/history`,
        membershipHistorySchema,
        {
          signal,
        },
      );
    },

    // ---- Assignments (assignments.controller.ts) ----------------------------------------------
    // Authenticated at the guard; the service enforces `<module>.assign` for the caller and
    // `<module>.view` for the assignee (D-049). An assignment never grants module access.
    /** GET /employees/:id/assignments — employees.view; lists only modules the caller may view. */
    listEmployeeAssignments(
      employeeId: string,
      query: In<typeof assignmentListQuerySchema>,
      signal?: AbortSignal,
    ) {
      const q = assignmentListQuerySchema.parse(query);
      return client.get(
        `/employees/${id(employeeId)}/assignments${toQuery({
          resourceType: q.resourceType,
          includeEnded: q.includeEnded ? "true" : "false",
        })}`,
        assignmentListSchema,
        { signal },
      );
    },
    /** GET /assignments?resourceType&resourceId — `<module>.view` record scope (404 outside). */
    listResourceAssignments(resourceType: ResourceType, resourceId: string, signal?: AbortSignal) {
      return client.get(
        `/assignments${toQuery({ resourceType, resourceId })}`,
        assignmentListSchema,
        { signal },
      );
    },
    /** POST /assignments */
    createAssignment(body: In<typeof createAssignmentRequestSchema>) {
      return send(
        "POST",
        "/assignments",
        createAssignmentRequestSchema,
        body,
        assignmentWithNamesSchema,
      );
    },
    /** POST /assignments/:id/end */
    endAssignment(assignmentId: string, body: In<typeof endAssignmentRequestSchema>) {
      return send(
        "POST",
        `/assignments/${id(assignmentId)}/end`,
        endAssignmentRequestSchema,
        body,
        assignmentWithNamesSchema,
      );
    },
    /** POST /assignments/:id/transfer */
    transferAssignment(assignmentId: string, body: In<typeof transferAssignmentRequestSchema>) {
      return send(
        "POST",
        `/assignments/${id(assignmentId)}/transfer`,
        transferAssignmentRequestSchema,
        body,
        assignmentWithNamesSchema,
      );
    },
    /** POST /assignments/bulk-transfer — needs `<module>.assign` at scope all. */
    bulkTransferAssignments(body: In<typeof bulkTransferAssignmentsRequestSchema>) {
      return send(
        "POST",
        "/assignments/bulk-transfer",
        bulkTransferAssignmentsRequestSchema,
        body,
        bulkTransferResponseSchema,
      );
    },

    // ---- Audit log and access review (owner only, D-046) --------------------------------------
    /** GET /audit-logs — owner only; cursor pagination. */
    listAuditEvents(query: In<typeof auditQuerySchema>, signal?: AbortSignal) {
      const q = auditQuerySchema.parse(query);
      return client.get(
        `/audit-logs${toQuery({
          cursor: q.cursor,
          limit: q.limit,
          actorEmployeeId: q.actorEmployeeId,
          employeeId: q.employeeId,
          action: q.action,
          category: q.category,
          module: q.module,
          from: q.from,
          to: q.to,
        })}`,
        auditPageSchema,
        { signal },
      );
    },
    /** GET /audit-logs/:id — owner only. */
    getAuditEvent(eventId: string, signal?: AbortSignal) {
      return client.get(`/audit-logs/${id(eventId)}`, auditEventSchema, { signal });
    },
    /** GET /access-review/employees/:id — owner only. */
    getAccessReview(employeeId: string, signal?: AbortSignal) {
      return client.get(`/access-review/employees/${id(employeeId)}`, accessReviewSchema, {
        signal,
      });
    },
    /** POST /access-review/employees/:id/reviewed — owner only. */
    markAccessReviewed(employeeId: string, body: In<typeof markAccessReviewedRequestSchema>) {
      return send(
        "POST",
        `/access-review/employees/${id(employeeId)}/reviewed`,
        markAccessReviewedRequestSchema,
        body,
        okResponseSchema,
      );
    },
  };
}

export type AdminApi = ReturnType<typeof createAdminApi>;

/** The app-wide instance, using the same-origin client (CSRF, credentials, 401 hook). */
export const adminApi: AdminApi = createAdminApi(apiClient);
