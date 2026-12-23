import { describe, expect, it } from "vitest";
import { CSV_BOM, csvCell, paiseToRupeesText, toCsv } from "./csv.js";

describe("csvCell", () => {
  it("leaves plain text alone", () => {
    expect(csvCell("Asha Rao")).toBe("Asha Rao");
  });

  it("quotes commas, quotes and line breaks, doubling inner quotes", () => {
    expect(csvCell("Rao, Asha")).toBe('"Rao, Asha"');
    expect(csvCell('the "big" trip')).toBe('"the ""big"" trip"');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
    expect(csvCell("a\rb")).toBe('"a\rb"');
  });

  it("neutralises spreadsheet formulas with a leading apostrophe", () => {
    for (const s of ["=HYPERLINK(1)", "+91 98", "-5+1", "-A1", "@SUM(A1)", "\tx", "\rx"]) {
      expect(csvCell(s).replace(/^"/, "").startsWith("'")).toBe(true);
    }
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("=a,b")).toBe('"\'=a,b"');
  });

  it("leaves a plain negative number as a number (FIN-005 registers), guards anything more", () => {
    expect(csvCell("-1000.00")).toBe("-1000.00");
    expect(csvCell("-5")).toBe("-5");
    for (const s of ["-1e3", "-5 ", "- 5", "-5.", "--5", "-.5", "+5"])
      expect(csvCell(s).startsWith("'"), s).toBe(true);
  });

  it("guards E.164 phones too, so the leading + cannot start a formula", () => {
    expect(csvCell("+919876543210")).toBe("'+919876543210");
  });

  it("writes null and undefined as empty, booleans and numbers as text", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(true)).toBe("true");
    expect(csvCell(12)).toBe("12");
  });

  it("joins arrays with a semicolon", () => {
    expect(csvCell(["Goa", "Kerala"])).toBe("Goa; Kerala");
    expect(csvCell([])).toBe("");
  });
});

describe("toCsv", () => {
  it("starts with a BOM, writes the header and uses CRLF", () => {
    const out = toCsv(["a", "b"], [["1", "x,y"]]);
    expect(out.startsWith(CSV_BOM)).toBe(true);
    expect(out).toBe(`${CSV_BOM}a,b\r\n1,"x,y"\r\n`);
  });

  it("rejects a row whose length differs from the header", () => {
    expect(() => toCsv(["a", "b"], [["1"]])).toThrow();
  });

  it("writes just the header for no rows", () => {
    expect(toCsv(["a"], [])).toBe(`${CSV_BOM}a\r\n`);
  });
});

describe("paiseToRupeesText", () => {
  it("formats integer paise as rupees with two decimals, no floats", () => {
    expect(paiseToRupeesText(0n)).toBe("0.00");
    expect(paiseToRupeesText(5n)).toBe("0.05");
    expect(paiseToRupeesText(123456n)).toBe("1234.56");
    expect(paiseToRupeesText(9007199254740993n)).toBe("90071992547409.93");
    expect(paiseToRupeesText(-150n)).toBe("-1.50");
  });
});
