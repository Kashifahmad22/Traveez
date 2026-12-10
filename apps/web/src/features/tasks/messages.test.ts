import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import {
  TASK_BUSINESS_MESSAGES,
  TASK_CHANGED_MESSAGE,
  taskBusinessCode,
  taskFormMessage,
  taskMutationMessage,
} from "./messages";

function unprocessable(code: string, path = "") {
  return new ApiError({
    status: 422,
    code: "BUSINESS_RULE_VIOLATION",
    message: "Server title",
    fieldErrors: [{ path, code, message: "server text" }],
  });
}

describe("taskMutationMessage", () => {
  it.each([
    "task_closed",
    "outcome_required",
    "assignee_cannot_see_record",
    "assignee_unchanged",
  ] as const)("maps the 422 %s to fixed copy, never the server text", (code) => {
    const message = taskMutationMessage(unprocessable(code));
    expect(message).toBe(TASK_BUSINESS_MESSAGES[code]);
    expect(message).not.toContain("server text");
  });

  it("asks for a reload on a 409 version conflict", () => {
    const conflict = new ApiError({ status: 409, code: "VERSION_CONFLICT", message: "x" });
    expect(taskMutationMessage(conflict)).toBe(TASK_CHANGED_MESSAGE);
  });

  it("uses the shared copy for not-found and forbidden", () => {
    expect(
      taskMutationMessage(new ApiError({ status: 404, code: "NOT_FOUND", message: "x" })),
    ).toBe("Not found or no access.");
    expect(
      taskMutationMessage(new ApiError({ status: 403, code: "FORBIDDEN", message: "x" })),
    ).toBe("You do not have permission to make this change.");
  });

  it("falls back to the generic message for anything that is not an API error", () => {
    expect(taskMutationMessage(new Error("boom"))).toBe(GENERIC_ERROR_MESSAGE);
  });
});

describe("taskBusinessCode", () => {
  it("ignores an unknown 422 sub-code and a 422 with a field path", () => {
    expect(taskBusinessCode(unprocessable("customer_archived"))).toBeUndefined();
    expect(taskBusinessCode(unprocessable("task_closed", "title"))).toBe("task_closed");
  });
});

describe("taskFormMessage", () => {
  it("shows the first unmatched server message only for a validation failure", () => {
    const validation = new ApiError({
      status: 400,
      code: "VALIDATION_FAILED",
      message: "Validation failed",
    });
    expect(taskFormMessage(validation, ["Title is too long."])).toBe("Title is too long.");
    expect(taskFormMessage(unprocessable("task_closed"), ["server text"])).toBe(
      TASK_BUSINESS_MESSAGES.task_closed,
    );
  });
});
