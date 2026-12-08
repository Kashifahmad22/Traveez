import { describe, expect, it } from "vitest";
import { uid } from "@/test/admin-fixtures";
import { CUSTOMER_ONE } from "@/test/customer-fixtures";
import { enquiryDetail } from "@/test/enquiry-fixtures";
import {
  buildCreatePayload,
  buildUpdatePayload,
  derivedNights,
  emptyEnquiryFormValues,
  formValuesFromEnquiry,
  type EnquiryFormValues,
} from "./enquiry-form-values";

function valid(overrides: Partial<EnquiryFormValues> = {}): EnquiryFormValues {
  return {
    ...emptyEnquiryFormValues(CUSTOMER_ONE),
    destinations: [{ value: "Goa" }],
    adults: "2",
    ...overrides,
  };
}

describe("nights", () => {
  it("are derived from the dates when both are set", () => {
    expect(derivedNights({ travelStart: "2027-03-10", travelEnd: "2027-03-14" })).toBe(4);
  });

  it("are not derived when a date is missing", () => {
    expect(derivedNights({ travelStart: "2027-03-10", travelEnd: "" })).toBeUndefined();
  });

  it("follow the dates in the create body, whatever was typed", () => {
    const result = buildCreatePayload(
      valid({ travelStart: "2027-03-10", travelEnd: "2027-03-14", nights: "9" }),
      {},
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.body.nights).toBe(4);
  });

  it("are rejected by the contract when the end is before the start", () => {
    const result = buildCreatePayload(
      valid({ travelStart: "2027-03-14", travelEnd: "2027-03-10" }),
      {},
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.map((i) => i.path)).toContain("travelEnd");
    }
  });
});

describe("travellers", () => {
  it("need one valid age per child; a bad age is reported on that child's row", () => {
    const result = buildCreatePayload(valid({ childAges: [{ age: "7" }, { age: "" }] }), {});
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.issues).toEqual([
        { path: "childAges.1", message: "Enter the child's age (0 to 17)." },
      ]);
  });

  it("send child ages as numbers in the order entered", () => {
    const result = buildCreatePayload(valid({ childAges: [{ age: "7" }, { age: "0" }] }), {});
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.body.childAges).toEqual([7, 0]);
  });

  it("refuse more than 17 for a child's age", () => {
    const result = buildCreatePayload(valid({ childAges: [{ age: "18" }] }), {});
    expect(result.ok).toBe(false);
  });
});

describe("budget", () => {
  it("is sent as a paise string", () => {
    const result = buildCreatePayload(valid({ budget: "1,25,000" }), {});
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.body.budgetPaise).toBe("12500000");
  });

  it("is omitted on create when blank", () => {
    const result = buildCreatePayload(valid({ budget: "" }), {});
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.body.budgetPaise).toBeUndefined();
  });

  it("is cleared with null on edit when blank", () => {
    const result = buildUpdatePayload(valid({ budget: "" }), { expectedVersion: 3 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.body.budgetPaise).toBeNull();
  });
});

describe("create and edit payloads", () => {
  it("need at least one destination", () => {
    const result = buildCreatePayload(valid({ destinations: [{ value: "  " }] }), {});
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.map((i) => i.path)).toContain("destinations");
  });

  it("send the owner only when one was chosen", () => {
    const owner = uid(11);
    const withOwner = buildCreatePayload(valid(), { ownerEmployeeId: owner });
    const without = buildCreatePayload(valid(), {});
    expect(withOwner.ok && withOwner.body.ownerEmployeeId).toBe(owner);
    expect(without.ok && without.body.ownerEmployeeId).toBeUndefined();
  });

  it("carry the version the form was opened with", () => {
    const result = buildUpdatePayload(valid(), { expectedVersion: 7 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.body.expectedVersion).toBe(7);
  });

  it("start the edit form from the server's view of the enquiry", () => {
    const values = formValuesFromEnquiry(
      enquiryDetail({ budgetPaise: "125050", childAges: [5, 9], destinations: ["Goa", "Kerala"] }),
    );
    expect(values.budget).toBe("1250.50");
    expect(values.childAges).toEqual([{ age: "5" }, { age: "9" }]);
    expect(values.destinations).toEqual([{ value: "Goa" }, { value: "Kerala" }]);
  });
});
