import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { ownerCandidate } from "@/test/customer-fixtures";
import { handoverPreview, handoverResult } from "@/test/crm-management-fixtures";
import { RIYA_ID } from "@/test/admin-fixtures";
import {
  ASSIGNEE_CANNOT_SEE_MESSAGE,
  buildHandoverRequest,
  describeHandoverResult,
  HANDOVER_TARGET_INVALID_MESSAGE,
  mapHandoverError,
  presentTypes,
  type HandoverDraft,
} from "./handover-model";

const target = ownerCandidate({ employeeId: RIYA_ID, name: "Riya Sharma" });
const REASON = "Leaving the company, handing over client work.";

function draft(overrides: Partial<HandoverDraft> = {}): HandoverDraft {
  return {
    selected: { customers: true, enquiries: true, tasks: true },
    targets: { customers: target, enquiries: target, tasks: target },
    reason: REASON,
    ...overrides,
  };
}

function apiError(
  status: number,
  fieldErrors: ApiError["fieldErrors"],
  code = "BUSINESS_RULE_VIOLATION",
) {
  return new ApiError({
    status,
    code: code as ApiError["code"],
    message: "server text",
    fieldErrors,
  });
}

describe("handover preview", () => {
  it("lists only the types the preview contains, in contract order", () => {
    expect(presentTypes(handoverPreview({ enquiries: undefined, tasks: undefined }))).toEqual([
      "customers",
    ]);
    expect(presentTypes(handoverPreview())).toEqual(["customers", "enquiries", "tasks"]);
  });
});

describe("buildHandoverRequest", () => {
  it("builds one target per chosen type and the reason, and passes the contract schema", () => {
    const { request, issues } = buildHandoverRequest(handoverPreview(), draft());
    expect(issues).toEqual({ types: {} });
    expect(request).toEqual({
      customers: { toEmployeeId: RIYA_ID },
      enquiries: { toEmployeeId: RIYA_ID },
      tasks: { toEmployeeId: RIYA_ID },
      reason: REASON,
    });
  });

  it("sends only the types that are ticked", () => {
    const { request } = buildHandoverRequest(
      handoverPreview(),
      draft({ selected: { customers: true, enquiries: false, tasks: false } }),
    );
    expect(request).toEqual({ customers: { toEmployeeId: RIYA_ID }, reason: REASON });
  });

  it("asks for a target on each chosen type and sends nothing", () => {
    const { request, issues } = buildHandoverRequest(
      handoverPreview(),
      draft({ targets: { customers: target } }),
    );
    expect(request).toBeUndefined();
    expect(issues.types).toEqual({
      enquiries: "Choose who takes over these enquiries.",
      tasks: "Choose who takes over these open follow-ups.",
    });
  });

  it("requires at least one type", () => {
    const { request, issues } = buildHandoverRequest(handoverPreview(), draft({ selected: {} }));
    expect(request).toBeUndefined();
    expect(issues.form).toBe("Choose at least one type to hand over.");
  });

  it.each(["", "   ", "abcd"])("rejects the reason %j with the 5-character rule", (reason) => {
    const { request, issues } = buildHandoverRequest(handoverPreview(), draft({ reason }));
    expect(request).toBeUndefined();
    expect(issues.reason).toBe("Give a reason of 5 to 500 characters.");
  });

  it("rejects a reason over 500 characters", () => {
    const { request, issues } = buildHandoverRequest(
      handoverPreview(),
      draft({ reason: "x".repeat(501) }),
    );
    expect(request).toBeUndefined();
    expect(issues.reason).toBe("Give a reason of 5 to 500 characters.");
  });

  it("never sends a type the preview does not contain", () => {
    const { request } = buildHandoverRequest(
      handoverPreview({ tasks: undefined }),
      draft({ selected: { customers: true, tasks: true } }),
    );
    expect(request).toEqual({ customers: { toEmployeeId: RIYA_ID }, reason: REASON });
  });
});

describe("describeHandoverResult", () => {
  it("states the counts the server returned, and only for the types it returned", () => {
    expect(describeHandoverResult(handoverResult())).toBe(
      "Handed over: 3 customers, 2 enquiries, 5 open follow-ups.",
    );
    expect(describeHandoverResult({ customers: { moved: 1 } })).toBe("Handed over: 1 customer.");
  });

  it("reports a handover that moved nothing", () => {
    expect(describeHandoverResult({})).toBe("Nothing was moved.");
  });
});

describe("mapHandoverError", () => {
  it("puts handover_target_invalid on the type its path names", () => {
    const view = mapHandoverError(
      apiError(422, [
        { path: "enquiries", code: "handover_target_invalid", message: "server text" },
      ]),
    );
    expect(view.types).toEqual({ enquiries: HANDOVER_TARGET_INVALID_MESSAGE });
    expect(view.form).toBeUndefined();
  });

  it("maps assignee_cannot_see_record to a whole-request message", () => {
    const view = mapHandoverError(
      apiError(422, [{ path: "", code: "assignee_cannot_see_record", message: "server text" }]),
    );
    expect(view.form).toBe(ASSIGNEE_CANNOT_SEE_MESSAGE);
    expect(view.types).toEqual({});
  });

  it("explains a 403 without the server's text", () => {
    const view = mapHandoverError(new ApiError({ status: 403, code: "FORBIDDEN", message: "x" }));
    expect(view.form).toBe(
      "You do not have permission to hand over this employee's CRM work. Nothing was moved.",
    );
  });

  it("uses the admin area's copy for anything else", () => {
    expect(
      mapHandoverError(new ApiError({ status: 500, code: "INTERNAL_ERROR", message: "x" })).form,
    ).toBe("Something went wrong.");
  });
});
