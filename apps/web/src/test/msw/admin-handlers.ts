import { http, HttpResponse } from "msw";
import {
  accessConfig,
  activationStatus,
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

/**
 * Default admin backend for component tests: a small directory, Riya's access, the owner's access
 * (isOwner) and no failures. Register with `server.use(...adminDefaultHandlers())` in a test, then
 * add one override per behaviour under test; later registrations take precedence.
 */
export function adminDefaultHandlers() {
  return [
    http.get(`${API}/departments`, () => HttpResponse.json(departments())),
    http.get(`${API}/permission-templates`, () => HttpResponse.json(templates())),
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
    http.post(`${API}/employees/:employeeId/access/preview`, async ({ request }) => {
      const body = (await request.json()) as {
        grants: never;
        sensitive: never;
        maxDiscountBps: number;
      };
      return HttpResponse.json(previewFor(accessConfig(), body));
    }),
    http.put(`${API}/employees/:employeeId/access`, async ({ request, params }) => {
      const body = (await request.json()) as {
        grants: never;
        sensitive: never;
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
  ];
}
