/**
 * CRM-3-BE: timeline excerpts are the first 200 UTF-16 units of the text (the contract's max), never
 * ending on a lone surrogate, so a view always validates and stays valid text.
 */
import { describe, expect, it } from "vitest";
import { excerptOf, TIMELINE_EXCERPT_MAX } from "../src/activity/excerpt";

describe("excerptOf", () => {
  it("keeps short text whole and cuts long text at 200 characters", () => {
    expect(excerptOf("short note")).toBe("short note");
    expect(excerptOf("a".repeat(200))).toBe("a".repeat(200));
    expect(excerptOf("b".repeat(450))).toBe("b".repeat(TIMELINE_EXCERPT_MAX));
  });

  it("never splits a surrogate pair at the cut", () => {
    // 199 ASCII characters, then an emoji (two UTF-16 units) straddling position 200.
    const text = `${"c".repeat(199)}\u{1F600}tail`;
    const cut = excerptOf(text);
    expect(cut).toBe("c".repeat(199));
    expect(cut.length).toBeLessThanOrEqual(TIMELINE_EXCERPT_MAX);
    expect(/[\uD800-\uDBFF]$/.test(cut)).toBe(false);
  });

  it("keeps a surrogate pair that fits entirely", () => {
    const text = `${"d".repeat(198)}\u{1F600}tail`;
    expect(excerptOf(text)).toBe(`${"d".repeat(198)}\u{1F600}`);
  });
});
