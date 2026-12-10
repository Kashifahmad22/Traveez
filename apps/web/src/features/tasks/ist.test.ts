import { describe, expect, it } from "vitest";
import { instantToIst, istToInstant, sameInstant, todayIst } from "./ist";

describe("istToInstant", () => {
  it("converts 11 Dec 2026 10:00 IST to 04:30 UTC, whatever the browser zone", () => {
    expect(istToInstant("2026-12-11", "10:00")).toBe("2026-12-11T04:30:00.000Z");
  });

  it("handles midnight IST, which is the previous day in UTC", () => {
    expect(istToInstant("2026-12-11", "00:00")).toBe("2026-12-10T18:30:00.000Z");
  });

  it("handles the last minute of the day", () => {
    expect(istToInstant("2026-12-31", "23:59")).toBe("2026-12-31T18:29:00.000Z");
  });

  it("rejects an impossible date, a malformed date and a malformed time", () => {
    expect(istToInstant("2026-02-31", "10:00")).toBeUndefined();
    expect(istToInstant("11/12/2026", "10:00")).toBeUndefined();
    expect(istToInstant("2026-12-11", "25:00")).toBeUndefined();
    expect(istToInstant("2026-12-11", "")).toBeUndefined();
  });
});

describe("instantToIst", () => {
  it("returns the IST date and time of a stored instant", () => {
    expect(instantToIst("2026-12-11T04:30:00.000Z")).toEqual({ date: "2026-12-11", time: "10:00" });
  });

  it("crosses the date boundary for a late UTC instant", () => {
    expect(instantToIst("2026-12-10T18:45:00Z")).toEqual({ date: "2026-12-11", time: "00:15" });
  });

  it("round-trips with istToInstant", () => {
    const instant = istToInstant("2027-01-02", "17:45");
    expect(instant).toBeDefined();
    expect(instantToIst(instant ?? "")).toEqual({ date: "2027-01-02", time: "17:45" });
  });
});

describe("todayIst", () => {
  it("is the IST date, so 19:00 UTC on 10 Dec is already 11 Dec in India", () => {
    expect(todayIst(new Date("2026-12-10T19:00:00Z"))).toBe("2026-12-11");
    expect(todayIst(new Date("2026-12-10T10:00:00Z"))).toBe("2026-12-10");
  });
});

describe("sameInstant", () => {
  it("compares moments, not strings", () => {
    expect(sameInstant("2026-12-11T04:30:00Z", "2026-12-11T04:30:00.000Z")).toBe(true);
    expect(sameInstant("2026-12-11T04:30:00Z", "2026-12-11T04:31:00Z")).toBe(false);
  });

  it("treats two nulls as the same and a null against a value as different", () => {
    expect(sameInstant(null, null)).toBe(true);
    expect(sameInstant(null, "2026-12-11T04:30:00Z")).toBe(false);
  });
});
