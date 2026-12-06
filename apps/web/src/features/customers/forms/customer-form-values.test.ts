import { createCustomerRequestSchema, updateCustomerRequestSchema } from "@ghar/contracts";
import { describe, expect, it } from "vitest";
import { customerDetail, PHONE } from "@/test/customer-fixtures";
import { displayPhone } from "../labels";
import { applyFieldIssues, formFieldFor } from "./form-field-errors";
import {
  buildCreatePayload,
  buildUpdatePayload,
  emptyCustomerFormValues,
  formValuesFromCustomer,
  hasChanges,
  parseTags,
  type CustomerFormValues,
} from "./customer-form-values";

function valuesWith(patch: Partial<CustomerFormValues>): CustomerFormValues {
  return {
    ...emptyCustomerFormValues(),
    displayName: "Meera Kapoor",
    phone: "9876543210",
    ...patch,
  };
}

describe("buildCreatePayload", () => {
  it("drops empty optional fields and trims the rest", () => {
    const payload = buildCreatePayload(
      valuesWith({
        displayName: "  Meera Kapoor ",
        email: "  ",
        city: " Pune ",
        gstin: "27aaapl1234c1zv",
        tags: " vip ,, family",
      }),
    );
    expect(payload).toMatchObject({
      displayName: "Meera Kapoor",
      city: "Pune",
      gstin: "27AAAPL1234C1ZV",
      tags: ["vip", "family"],
      country: "IN",
    });
    expect(payload).not.toHaveProperty("email");
    expect(payload).not.toHaveProperty("source");
    expect(payload).not.toHaveProperty("ownerEmployeeId");
  });

  it("the contract accepts the payload and normalises the phone to E.164", () => {
    const parsed = createCustomerRequestSchema.safeParse(
      buildCreatePayload(
        valuesWith({
          phone: "098765 43210",
          alternatePhones: [{ value: "+91 91234 56789" }, { value: " " }],
        }),
      ),
    );
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.phone).toBe(PHONE);
      expect(parsed.data.alternatePhones).toEqual(["+919123456789"]);
    }
  });
});

describe("buildUpdatePayload", () => {
  const original = customerDetail({
    email: "meera@example.test",
    tags: ["vip"],
    source: "WALK_IN",
  });

  it("sends only expectedVersion when nothing changed", () => {
    const body = buildUpdatePayload(formValuesFromCustomer(original), original);
    expect(body).toEqual({ expectedVersion: 1 });
    expect(hasChanges(body)).toBe(false);
  });

  it("treats the same phone typed another way as no change", () => {
    const body = buildUpdatePayload(
      valuesWith({ phone: "0 98765-43210", displayName: original.displayName }),
      original,
    );
    expect(body).not.toHaveProperty("phone");
  });

  it("sends a cleared optional field as null and a changed tag list in full", () => {
    const values = { ...formValuesFromCustomer(original), email: "", tags: "vip, corporate" };
    const body = buildUpdatePayload(values, original);
    expect(body).toEqual({ expectedVersion: 1, email: null, tags: ["vip", "corporate"] });
    expect(updateCustomerRequestSchema.safeParse(body).success).toBe(true);
  });
});

describe("form helpers", () => {
  it("parseTags trims and drops empty entries", () => {
    expect(parseTags(" a , ,b,, ")).toEqual(["a", "b"]);
    expect(parseTags("")).toEqual([]);
  });

  it("maps alternate-phone paths to their row's value field", () => {
    expect(formFieldFor("alternatePhones.2")).toBe("alternatePhones.2.value");
    expect(formFieldFor("phone")).toBe("phone");
    expect(formFieldFor("unknownField")).toBeUndefined();
  });

  it("returns messages that match no field so the form can show them", () => {
    const setError = () => undefined;
    const unmatched = applyFieldIssues(
      [
        { path: "phone", message: "Bad phone" },
        { path: "", message: "Whole form" },
      ],
      setError as never,
    );
    expect(unmatched).toEqual(["Whole form"]);
  });

  it("formats Indian numbers for display and leaves others as stored", () => {
    expect(displayPhone("+919876543210")).toBe("+91 98765 43210");
    expect(displayPhone("+442079460000")).toBe("+442079460000");
  });
});
