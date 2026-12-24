import { describe, expect, it } from "vitest";
import { formatConversionBps } from "./format";

describe("formatConversionBps (integer text only)", () => {
  it("shows basis points as a two-decimal percentage", () => {
    expect(formatConversionBps(4000)).toBe("40.00%");
    expect(formatConversionBps(2550)).toBe("25.50%");
    expect(formatConversionBps(10000)).toBe("100.00%");
    expect(formatConversionBps(5)).toBe("0.05%");
    expect(formatConversionBps(0)).toBe("0.00%");
  });

  it("shows an em dash when there was nothing to convert", () => {
    expect(formatConversionBps(null)).toBe("—");
  });

  it("never shows a float for a value the contract would not send", () => {
    expect(formatConversionBps(33.3)).toBe("—");
    expect(formatConversionBps(-1)).toBe("—");
  });
});
