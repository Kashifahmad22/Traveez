import { describe, expect, it } from "vitest";
import { addDestinationName } from "./chip-values";

describe("addDestinationName", () => {
  it("adds a trimmed name at the end", () => {
    expect(addDestinationName(["Goa"], "  Gokarna  ", 10)).toEqual(["Goa", "Gokarna"]);
  });

  it("ignores blank text", () => {
    expect(addDestinationName(["Goa"], "   ", 10)).toEqual(["Goa"]);
  });

  it("ignores a name already listed, ignoring case", () => {
    expect(addDestinationName(["Goa"], "goa", 10)).toEqual(["Goa"]);
  });

  it("never goes past the limit", () => {
    expect(addDestinationName(["A", "B"], "C", 2)).toEqual(["A", "B"]);
  });

  it("does not change the list it was given", () => {
    const current = ["Goa"];
    addDestinationName(current, "Ooty", 10);
    expect(current).toEqual(["Goa"]);
  });
});
