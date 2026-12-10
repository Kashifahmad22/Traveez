import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import {
  EXPORT_FAILED_MESSAGE,
  EXPORT_FORBIDDEN_MESSAGE,
  EXPORT_TOO_LARGE_MESSAGE,
  exportErrorMessage,
} from "./export-messages";

function apiError(status: number, code: string, fieldErrors: ApiError["fieldErrors"] = []) {
  return new ApiError({
    status,
    code: code as ApiError["code"],
    message: "server text",
    fieldErrors,
  });
}

describe("exportErrorMessage", () => {
  it("says to narrow the filters when the export is too large", () => {
    const error = apiError(422, "BUSINESS_RULE_VIOLATION", [
      { path: "", code: "export_too_large", message: "server text" },
    ]);
    expect(exportErrorMessage(error)).toBe("Too many rows — narrow the filters (max 10,000).");
    expect(EXPORT_TOO_LARGE_MESSAGE).toBe("Too many rows — narrow the filters (max 10,000).");
  });

  it("explains a missing export permission without the server's text", () => {
    expect(exportErrorMessage(apiError(403, "FORBIDDEN"))).toBe(EXPORT_FORBIDDEN_MESSAGE);
  });

  it("uses fixed copy for any other failure", () => {
    expect(exportErrorMessage(apiError(500, "INTERNAL_ERROR"))).toBe(EXPORT_FAILED_MESSAGE);
    expect(exportErrorMessage(new Error("boom"))).toBe(EXPORT_FAILED_MESSAGE);
  });

  it("shows the network message when the server cannot be reached", () => {
    const offline = new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "Cannot reach the server.",
    });
    expect(exportErrorMessage(offline)).toBe("Cannot reach the server.");
  });
});
