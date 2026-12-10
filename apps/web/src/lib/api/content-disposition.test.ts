import { describe, expect, it } from "vitest";
import { filenameFromContentDisposition } from "./content-disposition";

describe("filenameFromContentDisposition", () => {
  it("reads a quoted attachment filename", () => {
    expect(filenameFromContentDisposition('attachment; filename="customers-2026-12-10.csv"')).toBe(
      "customers-2026-12-10.csv",
    );
  });

  it("reads an unquoted filename", () => {
    expect(filenameFromContentDisposition("attachment; filename=enquiries-2026-12-10.csv")).toBe(
      "enquiries-2026-12-10.csv",
    );
  });

  it("returns undefined when the header or the filename is missing", () => {
    expect(filenameFromContentDisposition(null)).toBeUndefined();
    expect(filenameFromContentDisposition("attachment")).toBeUndefined();
  });

  it.each([
    'attachment; filename="../../etc/passwd"',
    'attachment; filename="a b.csv"',
    'attachment; filename="reporté.csv"',
    'attachment; filename=""',
  ])("refuses an unsafe or empty name: %s", (header) => {
    expect(filenameFromContentDisposition(header)).toBeUndefined();
  });
});
