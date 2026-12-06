import type { PermissionGrant, SensitivePermission } from "@ghar/contracts";
import { http, HttpResponse } from "msw";
import {
  accessConfig,
  accessReview,
  activationStatus,
  assignmentRow,
  auditEvent,
  riyaAssignments,
  departments,
  employeeDetail,
  employeeSummary,
  DEV_ID,
  LAKSHMI_ID,
  ownerSummary,
  pageOf,
  previewFor,
  RIYA_ID,
  templates,
  uid,
} from "../admin-fixtures";
import { IDS } from "../fixtures";
import { problem } from "./problems";

export const API = "/api/v1";

/** Employees known to the default backend. Tests reshape them with overrides. */
export function directoryEmployees() {
  return [
    employeeSummary(),
    employeeSummary({
      id: DEV_ID,
      name: "Dev Mehta",
      email: "dev@example.test",
      status: "INVITED",
      lastLoginAt: null,
    }),
    employeeSummary({
      id: LAKSHMI_ID,
      name: "Lakshmi Iyer",
      email: "lakshmi@example.test",
      status: "DEACTIVATED",
    }),
    ownerSummary(),
  ];
}

interface PreviewBody {
  source: "explicit" | "template" | "employee";
  grants?: PermissionGrant[];
  sensitive?: SensitivePermission[];
  maxDiscountBps?: number;
  templateId?: string;
  mode?: "merge" | "replace";
  sourceEmployeeId?: string;
}

/** Copy source used by the default backend: Dev's access, so copy-from has a visible difference. */
export function sourceAccessFor(sourceEmployeeId: string) {
  return accessConfig({
    employeeId: sourceEmployeeId,
    grants: [
      { module: "hotels", action: "view", scope: "all" },
      { module: "quotations", action: "create", scope: "own" },
    ],
    sensitive: ["sensitive.hotel_rates"],
    maxDiscountBps: 2000,
  });
}

/** Template grants overwrite the employee's grants for the same keys and keep the rest (merge). */
function mergedGrants(current: PermissionGrant[], template: PermissionGrant[]): PermissionGrant[] {
  const keys = new Set(template.map((g) => `${g.module}.${g.action}`));
  return [...current.filter((g) => !keys.has(`${g.module}.${g.action}`)), ...template];
}

function templateFor(templateId: string) {
  return templates().find((t) => t.id === templateId);
}

function sensitiveFor(
  mode: "merge" | "replace",
  current: readonly SensitivePermission[],
  template: readonly SensitivePermission[],
): SensitivePermission[] {
  if (mode === "replace") return [...template];
  return [...new Set([...current, ...template])];
}

/**
 * Default admin backend for component tests: a small directory, Riya's access, the owner's access
 * (isOwner) and no failures. Register with `server.use(...adminDefaultHandlers())` in a test, then
 * add one override per behaviour under test; later registrations take precedence.
 */
export function adminDefaultHandlers() {
  return [
    // ---- Employees -------------------------------------------------------------------------
    http.get(`${API}/employees`, () => HttpResponse.json(pageOf(directoryEmployees()))),
    http.get(`${API}/employees/:employeeId`, ({ params }) => {
      const id = String(params.employeeId);
      if (id === IDS.employee)
        return HttpResponse.json(
          employeeDetail({ ...ownerSummary(), phoneE164: null, joinDate: null, departments: [] }),
        );
      if (id === RIYA_ID) return HttpResponse.json(employeeDetail());
      const found = directoryEmployees().find((e) => e.id === id);
      if (!found) return problem(404, "NOT_FOUND");
      return HttpResponse.json(
        employeeDetail({ ...found, phoneE164: null, joinDate: null, departments: [] }),
      );
    }),
    http.get(`${API}/employees/:employeeId/activation`, ({ params }) =>
      HttpResponse.json(
        activationStatus({ status: params.employeeId === DEV_ID ? "INVITED" : "ACTIVE" }),
      ),
    ),

    // ---- Access ----------------------------------------------------------------------------
    http.get(`${API}/employees/:employeeId/access`, ({ params }) => {
      const id = String(params.employeeId);
      if (id === IDS.employee) {
        return HttpResponse.json(
          accessConfig({
            employeeId: IDS.employee,
            isOwner: true,
            grants: [],
            maxDiscountBps: 10000,
          }),
        );
      }
      return HttpResponse.json(accessConfig({ employeeId: id }));
    }),
    http.post(`${API}/employees/:employeeId/access/preview`, async ({ request, params }) => {
      const body = (await request.json()) as PreviewBody;
      const current = accessConfig({ employeeId: String(params.employeeId) });
      if (body.source === "template") {
        const template = body.templateId ? templateFor(body.templateId) : undefined;
        if (!template) return problem(404, "NOT_FOUND");
        const mode = body.mode ?? "merge";
        return HttpResponse.json(
          previewFor(current, {
            grants:
              mode === "replace" ? template.grants : mergedGrants(current.grants, template.grants),
            sensitive: sensitiveFor(mode, current.sensitive, template.sensitive),
            maxDiscountBps: template.maxDiscountBps,
          }),
        );
      }
      if (body.source === "employee") {
        const source = sourceAccessFor(body.sourceEmployeeId ?? "");
        return HttpResponse.json(
          previewFor(current, {
            grants: source.grants,
            sensitive: source.sensitive,
            maxDiscountBps: source.maxDiscountBps,
          }),
        );
      }
      return HttpResponse.json(
        previewFor(current, {
          grants: body.grants ?? [],
          sensitive: body.sensitive ?? [],
          maxDiscountBps: body.maxDiscountBps ?? 0,
        }),
      );
    }),
    http.put(`${API}/employees/:employeeId/access`, async ({ request, params }) => {
      const body = (await request.json()) as {
        grants: PermissionGrant[];
        sensitive: SensitivePermission[];
        maxDiscountBps: number;
        expectedPermissionsVersion: number;
      };
      return HttpResponse.json(
        accessConfig({
          employeeId: String(params.employeeId),
          grants: body.grants,
          sensitive: body.sensitive,
          maxDiscountBps: body.maxDiscountBps,
          permissionsVersion: body.expectedPermissionsVersion + 1,
        }),
      );
    }),
    http.post(`${API}/employees/:employeeId/access/apply-template`, async ({ request, params }) => {
      const body = (await request.json()) as {
        templateId: string;
        mode?: "merge" | "replace";
        expectedPermissionsVersion: number;
      };
      const template = templateFor(body.templateId);
      if (!template) return problem(404, "NOT_FOUND");
      const current = accessConfig({ employeeId: String(params.employeeId) });
      const mode = body.mode ?? "merge";
      return HttpResponse.json(
        accessConfig({
          employeeId: String(params.employeeId),
          grants:
            mode === "replace" ? template.grants : mergedGrants(current.grants, template.grants),
          sensitive: sensitiveFor(mode, current.sensitive, template.sensitive),
          maxDiscountBps: template.maxDiscountBps,
          templateAppliedId: template.id,
          permissionsVersion: body.expectedPermissionsVersion + 1,
        }),
      );
    }),
    http.post(`${API}/employees/:employeeId/access/copy-from`, async ({ request, params }) => {
      const body = (await request.json()) as {
        sourceEmployeeId: string;
        expectedPermissionsVersion: number;
      };
      const source = sourceAccessFor(body.sourceEmployeeId);
      return HttpResponse.json(
        accessConfig({
          employeeId: String(params.employeeId),
          grants: source.grants,
          sensitive: source.sensitive,
          maxDiscountBps: source.maxDiscountBps,
          permissionsVersion: body.expectedPermissionsVersion + 1,
        }),
      );
    }),

    // ---- Templates -------------------------------------------------------------------------
    http.get(`${API}/permission-templates`, () => HttpResponse.json(templates())),
    http.get(`${API}/permission-templates/:templateId`, ({ params }) => {
      const found = templateFor(String(params.templateId));
      return found ? HttpResponse.json(found) : problem(404, "NOT_FOUND");
    }),
    http.post(`${API}/permission-templates`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json(
        { ...templates()[0], ...body, id: uid(21), appliedToEmployees: 0, isSystem: false },
        { status: 201 },
      );
    }),
    http.put(`${API}/permission-templates/:templateId`, async ({ request, params }) => {
      const body = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json({
        ...templates()[0],
        ...body,
        id: String(params.templateId),
        appliedToEmployees: 3,
      });
    }),
    http.post(`${API}/permission-templates/:templateId/reapply`, () =>
      HttpResponse.json({
        results: [
          { employeeId: RIYA_ID, outcome: "UPDATED" },
          { employeeId: DEV_ID, outcome: "UNCHANGED" },
          { employeeId: LAKSHMI_ID, outcome: "SKIPPED", reason: "Deactivated employee" },
        ],
      }),
    ),

    // ---- Departments -----------------------------------------------------------------------
    http.get(`${API}/departments`, ({ request }) => {
      const includeArchived = new URL(request.url).searchParams.get("includeArchived") === "true";
      return HttpResponse.json(departments().filter((d) => includeArchived || !d.archived));
    }),
    http.post(`${API}/departments`, async ({ request }) => {
      const body = (await request.json()) as { name: string; code: string };
      return HttpResponse.json(
        { id: uid(30), name: body.name, code: body.code, isSystem: false, archived: false },
        { status: 201 },
      );
    }),
    http.patch(`${API}/departments/:departmentId`, async ({ request, params }) => {
      const body = (await request.json()) as { name?: string; code?: string };
      const current = departments().find((d) => d.id === String(params.departmentId));
      if (!current) return problem(404, "NOT_FOUND");
      return HttpResponse.json({ ...current, ...body });
    }),
    http.post(`${API}/departments/:departmentId/archive`, ({ params }) => {
      const current = departments().find((d) => d.id === String(params.departmentId));
      if (!current) return problem(404, "NOT_FOUND");
      return HttpResponse.json({ ...current, archived: true });
    }),
    http.get(`${API}/departments/:departmentId/members`, ({ request }) => {
      const url = new URL(request.url);
      const page = Number(url.searchParams.get("page") ?? "1");
      const pageSize = Number(url.searchParams.get("pageSize") ?? "25");
      const members = [
        {
          employeeId: RIYA_ID,
          name: "Riya Sharma",
          email: "riya@example.test",
          status: "ACTIVE",
          isPrimary: true,
        },
        {
          employeeId: DEV_ID,
          name: "Dev Mehta",
          email: "dev@example.test",
          status: "INVITED",
          isPrimary: false,
        },
      ];
      return HttpResponse.json({ items: members, page, pageSize, total: members.length });
    }),
    http.put(`${API}/employees/:employeeId/departments`, async ({ request }) => {
      const body = (await request.json()) as {
        primaryDepartmentId: string;
        additionalDepartmentIds: string[];
      };
      const names = new Map(departments().map((d) => [d.id, d.name]));
      return HttpResponse.json([
        {
          departmentId: body.primaryDepartmentId,
          departmentName: names.get(body.primaryDepartmentId) ?? "",
          isPrimary: true,
        },
        ...body.additionalDepartmentIds.map((id) => ({
          departmentId: id,
          departmentName: names.get(id) ?? "",
          isPrimary: false,
        })),
      ]);
    }),
    http.get(`${API}/employees/:employeeId/departments/history`, () => HttpResponse.json([])),

    // ---- Assignments (default: Riya's rows; the list filters apply as the API does) --------------
    http.get(`${API}/employees/:employeeId/assignments`, ({ request }) => {
      const url = new URL(request.url);
      const type = url.searchParams.get("resourceType");
      const includeEnded = url.searchParams.get("includeEnded") === "true";
      return HttpResponse.json(
        riyaAssignments().filter(
          (row) =>
            (type === null || row.resourceType === type) &&
            (includeEnded || row.unassignedAt === null),
        ),
      );
    }),
    http.post(`${API}/assignments/:assignmentId/end`, ({ params }) =>
      HttpResponse.json(
        assignmentRow({
          id: String(params.assignmentId),
          unassignedAt: "2026-12-05T10:00:00.000Z",
        }),
      ),
    ),
    http.post(`${API}/assignments/:assignmentId/transfer`, async ({ request, params }) => {
      const body = (await request.json()) as { toEmployeeId: string };
      return HttpResponse.json(
        assignmentRow({
          id: String(params.assignmentId),
          employeeId: body.toEmployeeId,
          employeeName: "Dev Mehta",
        }),
      );
    }),
    http.post(`${API}/assignments/bulk-transfer`, () => HttpResponse.json({ transferred: 2 })),

    // ---- Audit log (owner only; cursor pages) -----------------------------------------------
    http.get(`${API}/audit-logs`, () =>
      HttpResponse.json({ items: [auditEvent()], nextCursor: null }),
    ),

    // ---- Access review (owner only) ------------------------------------------------------------
    http.get(`${API}/access-review/employees/:employeeId`, ({ params }) => {
      if (String(params.employeeId) !== RIYA_ID) return problem(404, "NOT_FOUND");
      return HttpResponse.json(accessReview());
    }),
    http.post(`${API}/access-review/employees/:employeeId/reviewed`, () =>
      HttpResponse.json({ ok: true }),
    ),
  ];
}
