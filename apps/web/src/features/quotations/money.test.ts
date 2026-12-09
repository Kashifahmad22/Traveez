import { describe, expect, it } from "vitest";
import {
  bpsToPercentInputText,
  formatBps,
  formatMoney,
  formatPaiseInr,
  minorToInputText,
  parseCurrencyAmount,
  parsePercentToBps,
  parseQuantity,
  parseRupeesToPaise,
} from "./money";

describe("formatPaiseInr (en-IN grouping, sign kept)", () => {
  it.each([
    ["0", "₹0.00"],
    ["5", "₹0.05"],
    ["150050", "₹1,500.50"],
    ["12345600", "₹1,23,456.00"],
    ["123456789", "₹12,34,567.89"],
    ["-123400", "-₹1,234.00"],
  ])("formats %s paise as %s", (wire, text) => {
    expect(formatPaiseInr(wire)).toBe(text);
  });

  it("rejects a value that is not a wire integer string", () => {
    expect(() => formatPaiseInr("12.5")).toThrow();
  });
});

describe("formatMoney", () => {
  it("shows INR with the rupee sign and other currencies with their code", () => {
    expect(formatMoney({ currency: "INR", amountMinor: "250000" })).toBe("₹2,500.00");
    expect(formatMoney({ currency: "USD", amountMinor: "12345" })).toBe("123.45 USD");
    expect(formatMoney({ currency: "JPY", amountMinor: "1234567" })).toBe("12,34,567 JPY");
  });
});

describe("parseAmountToMinor (string-only, no floats)", () => {
  it.each([
    ["1,500.50", "150050"],
    ["12", "1200"],
    ["12.5", "1250"],
    ["0.05", "5"],
    ["12,34,567.89", "123456789"],
    [" 1500 ", "150000"],
    ["0", "0"],
  ])("parses %s to %s paise", (input, minor) => {
    expect(parseRupeesToPaise(input)).toEqual({ ok: true, value: minor });
  });

  it.each(["1.234", "-5", "1e3", "", "  ", "1,5", "abc", "1.", "+5", "12 000", "1.2.3"])(
    "rejects %j",
    (input) => {
      expect(parseRupeesToPaise(input).ok).toBe(false);
    },
  );

  it("explains the decimal limit", () => {
    const result = parseRupeesToPaise("1.234");
    expect(result).toEqual({ ok: false, message: "Use at most 2 decimal places." });
  });

  it("rejects amounts with too many integer digits", () => {
    expect(parseRupeesToPaise("12345678901234").ok).toBe(false);
  });

  it("uses the currency exponent: whole units only for JPY, three places for KWD", () => {
    expect(parseCurrencyAmount("1,500", "JPY")).toEqual({ ok: true, value: "1500" });
    expect(parseCurrencyAmount("1.5", "JPY").ok).toBe(false);
    expect(parseCurrencyAmount("1.235", "KWD")).toEqual({ ok: true, value: "1235" });
    expect(parseCurrencyAmount("1.2345", "KWD").ok).toBe(false);
  });
});

describe("minorToInputText", () => {
  it("prints plain input text with no grouping so it round-trips", () => {
    expect(minorToInputText("150050", 2)).toBe("1500.50");
    expect(minorToInputText("5", 2)).toBe("0.05");
    expect(minorToInputText("1500", 0)).toBe("1500");
    const back = parseRupeesToPaise(minorToInputText("123456789", 2));
    expect(back).toEqual({ ok: true, value: "123456789" });
  });
});

describe("percentages and basis points", () => {
  it.each([
    ["12", 1200],
    ["12.5", 1250],
    ["12.50", 1250],
    ["0.01", 1],
    ["100", 10000],
  ])("parses %s%% to %i bps", (input, bps) => {
    expect(parsePercentToBps(input)).toEqual({ ok: true, value: bps });
  });

  it.each(["-1", "12.345", "1e2", "", "%", "10000000"])("rejects %j", (input) => {
    expect(parsePercentToBps(input).ok).toBe(false);
  });

  it("prints bps for inputs and for display", () => {
    expect(bpsToPercentInputText(1250)).toBe("12.50");
    expect(bpsToPercentInputText(1200)).toBe("12");
    expect(formatBps(1800)).toBe("18%");
    expect(formatBps(250)).toBe("2.50%");
  });
});

describe("parseQuantity", () => {
  it("accepts whole numbers from 1 to 1,000,000", () => {
    expect(parseQuantity("4")).toEqual({ ok: true, value: 4 });
    expect(parseQuantity("1000000")).toEqual({ ok: true, value: 1_000_000 });
  });
  it.each(["0", "1.5", "-1", "", "1000001"])("rejects %j", (input) => {
    expect(parseQuantity(input).ok).toBe(false);
  });
});
