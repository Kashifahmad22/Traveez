import { describe, expect, it } from "vitest";
import { formatPaiseInr, paiseToRupeesInput, rupeesToPaise } from "./money";

describe("budget conversion (rupees to paise, no floats)", () => {
  it("converts Indian-grouped rupees to a paise string", () => {
    expect(rupeesToPaise("1,25,000")).toEqual({ ok: true, paise: "12500000" });
  });

  it("pads one decimal and keeps two", () => {
    expect(rupeesToPaise("1250.5")).toEqual({ ok: true, paise: "125050" });
    expect(rupeesToPaise("0.01")).toEqual({ ok: true, paise: "1" });
  });

  it("refuses more than two decimals, signs and words", () => {
    expect(rupeesToPaise("12.345").ok).toBe(false);
    expect(rupeesToPaise("-5").ok).toBe(false);
    expect(rupeesToPaise("abc").ok).toBe(false);
  });

  it("round-trips a stored paise value into the input text", () => {
    expect(paiseToRupeesInput("125050")).toBe("1250.50");
    expect(paiseToRupeesInput("0")).toBe("0.00");
  });

  it("formats stored paise with en-IN grouping for display", () => {
    expect(formatPaiseInr("12345600")).toBe("₹1,23,456.00");
    expect(formatPaiseInr("5")).toBe("₹0.05");
  });
});
