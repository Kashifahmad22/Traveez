import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS, AUDIT_CATEGORIES } from "./admin.js";
import { problemSchema } from "./common.js";
import {
  createCustomerAccessRequestSchema,
  createCustomerRequestSchema,
  CUSTOMER_LOOKUP_RESTRICTED_KEYS,
  customerAccessRequestReviewSchema,
  customerAccessRequestSchema,
  customerDetailSchema,
  customerListQuerySchema,
  customerLookupQuerySchema,
  customerLookupResponseSchema,
  customerSummarySchema,
  duplicateCustomerErrorSchema,
  MAX_ALTERNATE_PHONES,
  normalizePhone,
  OWNER_CANDIDATE_KEYS,
  ownerCandidateListSchema,
  ownerCandidateQuerySchema,
  ownerCandidateSchema,
  phoneE164Schema,
  transferCustomerOwnerRequestSchema,
  updateCustomerRequestSchema,
} from "./customers.js";

const ID = "0193a9f2-6c1e-7b3a-9f00-000000000001";
const ID2 = "0193a9f2-6c1e-7b3a-9f00-000000000002";
const AT = "2026-12-06T10:00:00.000Z";

describe("normalizePhone (D-060)", () => {
  it.each([
    ["9876543210", "+919876543210"],
    ["98765 43210", "+919876543210"],
    ["98765-43210", "+919876543210"],
    ["(98765) 43210", "+919876543210"],
    ["+91 98765 43210", "+919876543210"],
    ["+91-98765-43210", "+919876543210"],
    ["919876543210", "+919876543210"],
    ["09876543210", "+919876543210"],
    ["0091 98765 43210", "+919876543210"],
    ["022 2345 6789", "+912223456789"],
    ["+44 20 7946 0958", "+442079460958"],
    ["0044 20 7946 0958", "+442079460958"],
    ["+1 (415) 555-2671", "+14155552671"],
    ["  9876543210  ", "+919876543210"],
  ])("normalises %j to %s", (raw, e164) => {
    expect(normalizePhone(raw)).toBe(e164);
  });

  it.each([
    [""],
    ["   "],
    ["98765"],
    ["987654321"], // 9 digits
    ["98765432101"], // 11 digits without a trunk 0
    ["0987654321"], // trunk 0 + 9 digits
    ["000987654321"], // 00 prefix + a country code starting with 0
    ["+0919876543210"], // country code cannot start with 0
    ["+91 09876543210"], // +91 with a trunk 0
    ["+91 987654321"], // +91 with 9 national digits
    ["+91 98765432101"], // +91 with 11 national digits
    ["+1234567"], // fewer than 8 digits after +
    ["+1234567890123456"], // more than 15 digits
    ["98765abc10"],
    ["98765+43210"],
    ["++919876543210"],
    ["9876543210 ext 12"],
    ["9".repeat(40)],
  ])("rejects %j", (raw) => {
    expect(normalizePhone(raw)).toBeNull();
  });

  it("different spellings of one number produce the same dedupe key", () => {
    const spellings = ["9876543210", "+91 98765 43210", "09876543210", "0091-9876543210"];
    expect(new Set(spellings.map(normalizePhone))).toEqual(new Set(["+919876543210"]));
  });

  it("every normalised value satisfies the stored E.164 schema", () => {
    for (const raw of ["9876543210", "+442079460958", "022 2345 6789"]) {
      expect(phoneE164Schema.safeParse(normalizePhone(raw)).success).toBe(true);
    }
  });
});

const createBody = {
  type: "INDIVIDUAL",
  displayName: "  Priya Sharma ",
  phone: "98765 43210",
};

describe("create customer request", () => {
  it("normalises the phone and trims text, defaulting country to IN", () => {
    const r = createCustomerRequestSchema.parse(createBody);
    expect(r.phone).toBe("+919876543210");
    expect(r.displayName).toBe("Priya Sharma");
    expect(r.country).toBe("IN");
    expect(r.alternatePhones).toEqual([]);
    expect(r.tags).toEqual([]);
  });

  it("rejects an invalid phone with a phone field error", () => {
    const r = createCustomerRequestSchema.safeParse({ ...createBody, phone: "12345" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["phone"]);
  });

  it("rejects unknown and server-owned fields (strict)", () => {
    for (const extra of [
      { lifecycle: "ACTIVE" },
      { ownerId: ID },
      { departmentId: ID },
      { phoneE164: "+919876543210" },
      { pan: "ABCDE1234F" },
      { aadhaar: "123412341234" },
    ]) {
      expect(createCustomerRequestSchema.safeParse({ ...createBody, ...extra }).success).toBe(
        false,
      );
    }
  });

  it("normalises alternate phones and rejects repeats of any phone within the request", () => {
    const ok = createCustomerRequestSchema.parse({
      ...createBody,
      alternatePhones: ["+44 20 7946 0958"],
    });
    expect(ok.alternatePhones).toEqual(["+442079460958"]);
    const dupPrimary = createCustomerRequestSchema.safeParse({
      ...createBody,
      alternatePhones: ["+91 98765 43210"],
    });
    expect(dupPrimary.success).toBe(false);
    expect(dupPrimary.error?.issues[0]?.path).toEqual(["alternatePhones", 0]);
    const tooMany = createCustomerRequestSchema.safeParse({
      ...createBody,
      alternatePhones: Array.from(
        { length: MAX_ALTERNATE_PHONES + 1 },
        (_, i) => `+4420794609${String(i).padStart(2, "0")}`,
      ),
    });
    expect(tooMany.success).toBe(false);
  });

  it("GSTIN must be valid and agree with the state code; Indian fields only for country IN", () => {
    const corp = { ...createBody, type: "CORPORATE", displayName: "Acme Travels Pvt Ltd" };
    expect(
      createCustomerRequestSchema.safeParse({
        ...corp,
        gstin: "27AAPFU0939F1ZV",
        stateCode: "27",
      }).success,
    ).toBe(true);
    expect(
      createCustomerRequestSchema.safeParse({ ...corp, gstin: "27AAPFU0939F1ZV", stateCode: "29" })
        .success,
    ).toBe(false);
    expect(createCustomerRequestSchema.safeParse({ ...corp, gstin: "NOT-A-GSTIN" }).success).toBe(
      false,
    );
    expect(
      createCustomerRequestSchema.safeParse({ ...createBody, country: "AE", stateCode: "27" })
        .success,
    ).toBe(false);
    expect(createCustomerRequestSchema.safeParse({ ...createBody, country: "india" }).success).toBe(
      false,
    );
  });

  it("lowercases email and rejects malformed email", () => {
    expect(
      createCustomerRequestSchema.parse({ ...createBody, email: " Priya@Example.COM " }).email,
    ).toBe("priya@example.com");
    expect(createCustomerRequestSchema.safeParse({ ...createBody, email: "nope" }).success).toBe(
      false,
    );
  });

  it("an explicit owner is optional (the server checks customers.assign)", () => {
    expect(
      createCustomerRequestSchema.parse({ ...createBody, ownerEmployeeId: ID }).ownerEmployeeId,
    ).toBe(ID);
  });
});

describe("update customer request", () => {
  it("needs expectedVersion and at least one change; can clear optional fields", () => {
    expect(updateCustomerRequestSchema.safeParse({ expectedVersion: 3 }).success).toBe(false);
    expect(updateCustomerRequestSchema.safeParse({ email: null }).success).toBe(false);
    const r = updateCustomerRequestSchema.parse({
      expectedVersion: 3,
      email: null,
      phone: "09876543210",
    });
    expect(r.email).toBeNull();
    expect(r.phone).toBe("+919876543210");
  });

  it("cannot change lifecycle, owner or department here", () => {
    for (const extra of [
      { lifecycle: "INACTIVE" },
      { ownerEmployeeId: ID },
      { departmentId: ID },
    ]) {
      expect(updateCustomerRequestSchema.safeParse({ expectedVersion: 1, ...extra }).success).toBe(
        false,
      );
    }
  });
});

describe("owner transfer request", () => {
  it("needs the new owner, a reason and the expected version", () => {
    expect(
      transferCustomerOwnerRequestSchema.safeParse({
        employeeId: ID,
        reason: "Handover to Ravi",
        expectedVersion: 2,
      }).success,
    ).toBe(true);
    expect(
      transferCustomerOwnerRequestSchema.safeParse({ employeeId: ID, expectedVersion: 2 }).success,
    ).toBe(false);
  });
});

const owner = { employeeId: ID2, name: "Asha Verma" };
const summary = {
  id: ID,
  type: "INDIVIDUAL",
  displayName: "Priya Sharma",
  phoneE164: "+919876543210",
  email: null,
  city: "Pune",
  lifecycle: "PROSPECT",
  owner,
  departmentId: ID2,
  tags: [],
  archived: false,
  updatedAt: AT,
};
const detail = {
  ...summary,
  alternatePhones: [],
  stateCode: "27",
  country: "IN",
  gstin: null,
  source: "WHATSAPP",
  createdAt: AT,
  createdBy: owner,
  version: 1,
  allowedActions: ["edit", "archive", "transfer_owner"],
};

describe("customer views", () => {
  it("summary and detail parse, and reject extra or sensitive fields", () => {
    expect(customerSummarySchema.safeParse(summary).success).toBe(true);
    expect(customerDetailSchema.safeParse(detail).success).toBe(true);
    for (const extra of [{ panEnc: "x" }, { pan: "ABCDE1234F" }, { totalPaidPaise: "100" }]) {
      expect(customerDetailSchema.safeParse({ ...detail, ...extra }).success).toBe(false);
    }
  });

  it("a stored phone must be E.164", () => {
    expect(customerSummarySchema.safeParse({ ...summary, phoneE164: "9876543210" }).success).toBe(
      false,
    );
  });
});

describe("customer list query", () => {
  it("flat parameters with defaults; unknown parameters and sorts are refused", () => {
    const q = customerListQuerySchema.parse({ q: "priya", includeArchived: "true" });
    expect(q).toMatchObject({ page: 1, includeArchived: true, sort: "-updatedAt" });
    expect(customerListQuerySchema.parse({}).includeArchived).toBe(false);
    expect(customerListQuerySchema.safeParse({ sort: "phoneE164" }).success).toBe(false);
    expect(customerListQuerySchema.safeParse({ ownerId: ID }).success).toBe(false);
    expect(customerListQuerySchema.safeParse({ pageSize: "500" }).success).toBe(false);
  });
});

describe("lookup (dedupe before create, D-062)", () => {
  it("normalises the queried phone", () => {
    expect(customerLookupQuerySchema.parse({ phone: "098765 43210" }).phone).toBe("+919876543210");
    expect(customerLookupQuerySchema.safeParse({ phone: "123" }).success).toBe(false);
  });

  it("NOT_FOUND and VISIBLE parse", () => {
    expect(customerLookupResponseSchema.safeParse({ result: "NOT_FOUND" }).success).toBe(true);
    expect(
      customerLookupResponseSchema.safeParse({
        result: "VISIBLE",
        customer: {
          id: ID,
          displayName: "Priya Sharma",
          phoneE164: "+919876543210",
          lifecycle: "PROSPECT",
          archived: false,
          owner,
          matchedOn: "PRIMARY",
        },
      }).success,
    ).toBe(true);
  });

  it("RESTRICTED discloses existence only: no id, name, phone or owner", () => {
    const restricted = { result: "RESTRICTED", canRequestAccess: true, pendingRequestId: null };
    expect(customerLookupResponseSchema.safeParse(restricted).success).toBe(true);
    expect([...CUSTOMER_LOOKUP_RESTRICTED_KEYS].sort()).toEqual(
      ["canRequestAccess", "pendingRequestId", "result"].sort(),
    );
    for (const leak of [
      { customerId: ID },
      { id: ID },
      { displayName: "Priya" },
      { owner },
      { ownerName: "Asha" },
      { phoneE164: "+919876543210" },
      { customer: { id: ID } },
    ]) {
      expect(customerLookupResponseSchema.safeParse({ ...restricted, ...leak }).success).toBe(
        false,
      );
    }
  });
});

describe("duplicate-record problem (409)", () => {
  const base = {
    type: "https://errors.ghar.example/duplicate-record",
    title: "A customer with this phone number already exists",
    status: 409,
    code: "DUPLICATE_RECORD",
    correlationId: "req-1",
    fieldErrors: [{ path: "phone", code: "phone_in_use", message: "Already in use" }],
  };

  it("carries existingId only when the caller can view the existing customer", () => {
    expect(duplicateCustomerErrorSchema.safeParse({ ...base, existingId: ID }).success).toBe(true);
    expect(duplicateCustomerErrorSchema.safeParse(base).success).toBe(true);
    // Every error still parses with the generic problem schema.
    expect(problemSchema.safeParse({ ...base, existingId: ID }).success).toBe(true);
  });

  it("names the offending phone field and nothing about the owner", () => {
    expect(duplicateCustomerErrorSchema.safeParse({ ...base, fieldErrors: [] }).success).toBe(
      false,
    );
    expect(duplicateCustomerErrorSchema.safeParse({ ...base, ownerName: "Asha" }).success).toBe(
      false,
    );
  });
});

describe("access requests (D-063)", () => {
  it("create request normalises the phone and needs a reason", () => {
    const r = createCustomerAccessRequestSchema.parse({
      phone: "98765 43210",
      reason: "Customer called me directly",
    });
    expect(r.phone).toBe("+919876543210");
    expect(
      createCustomerAccessRequestSchema.safeParse({ phone: "9876543210", reason: "" }).success,
    ).toBe(false);
    expect(
      createCustomerAccessRequestSchema.safeParse({
        phone: "9876543210",
        reason: "Customer called",
        customerId: ID,
      }).success,
    ).toBe(false);
  });

  it("the requester's view has no customer details; customerId only once approved", () => {
    const mine = {
      id: ID,
      status: "PENDING",
      phoneE164: "+919876543210",
      reason: "Customer called me",
      createdAt: AT,
      decidedAt: null,
      decisionNote: null,
      customerId: null,
    };
    expect(customerAccessRequestSchema.safeParse(mine).success).toBe(true);
    expect(customerAccessRequestSchema.safeParse({ ...mine, customerId: ID }).success).toBe(false);
    expect(
      customerAccessRequestSchema.safeParse({
        ...mine,
        status: "APPROVED",
        decidedAt: AT,
        customerId: ID,
      }).success,
    ).toBe(true);
    expect(customerAccessRequestSchema.safeParse({ ...mine, customerName: "Priya" }).success).toBe(
      false,
    );
  });

  it("the reviewer's view names requester and customer", () => {
    expect(
      customerAccessRequestReviewSchema.safeParse({
        id: ID,
        status: "PENDING",
        reason: "Customer called me",
        createdAt: AT,
        requester: { employeeId: ID2, name: "Ravi Kumar" },
        customer: { id: ID, displayName: "Priya Sharma", phoneE164: "+919876543210", owner },
        decidedAt: null,
        decidedBy: null,
        decisionNote: null,
      }).success,
    ).toBe(true);
  });
});

describe("audit registry", () => {
  it("every customer action is registered under the customers category and module", () => {
    expect(AUDIT_CATEGORIES).toContain("customers");
    // CUSTOMER_PREFERENCES_UPDATED is a CRM-3 action, checked with the other CRM-3/CRM-4 actions below.
    const customerActions = Object.entries(AUDIT_ACTIONS).filter(
      ([k]) => k.startsWith("CUSTOMER_") && k !== "CUSTOMER_PREFERENCES_UPDATED",
    );
    expect(customerActions.map(([k]) => k).sort()).toEqual(
      [
        "CUSTOMER_ACCESS_APPROVED",
        "CUSTOMER_ACCESS_CANCELLED",
        "CUSTOMER_ACCESS_REJECTED",
        "CUSTOMER_ACCESS_REQUESTED",
        "CUSTOMER_ARCHIVED",
        "CUSTOMER_CREATED",
        "CUSTOMER_LOOKUP_RESTRICTED",
        "CUSTOMER_OWNER_CHANGED",
        "CUSTOMER_RESTORED",
        "CUSTOMER_UPDATED",
      ].sort(),
    );
    for (const [, v] of customerActions) {
      expect(v).toEqual({ category: "customers", module: "customers" });
    }
  });
});

describe("CRM-3 and CRM-4 audit actions (D-070, D-072)", () => {
  // Every action the API writes for travellers, preferences, interactions, notes and enquiries must be
  // registered; otherwise the audit viewer files it under "system".
  const expected: Record<string, string> = {
    CUSTOMER_PREFERENCES_UPDATED: "customers",
    TRAVELLER_CREATED: "customers",
    TRAVELLER_UPDATED: "customers",
    TRAVELLER_ARCHIVED: "customers",
    TRAVELLER_RESTORED: "customers",
    INTERACTION_LOGGED: "crm",
    NOTE_CREATED: "crm",
    NOTE_UPDATED: "crm",
    ENQUIRY_CREATED: "enquiries",
    ENQUIRY_UPDATED: "enquiries",
    ENQUIRY_STATUS_CHANGED: "enquiries",
    ENQUIRY_OWNER_CHANGED: "enquiries",
    ENQUIRY_ARCHIVED: "enquiries",
    ENQUIRY_RESTORED: "enquiries",
  };

  it.each(Object.entries(expected))(
    "%s is registered under the customers category with module %s",
    (action, module) => {
      const registry = AUDIT_ACTIONS as Record<string, { category: string; module: string | null }>;
      expect(registry[action]).toEqual({ category: "customers", module });
    },
  );

  it("no other TRAVELLER_, INTERACTION_, NOTE_ or ENQUIRY_ action is registered", () => {
    const registered = Object.keys(AUDIT_ACTIONS).filter((k) =>
      /^(TRAVELLER|INTERACTION|NOTE|ENQUIRY)_/.test(k),
    );
    expect(registered.sort()).toEqual(
      Object.keys(expected)
        .filter((k) => k !== "CUSTOMER_PREFERENCES_UPDATED")
        .sort(),
    );
  });
});

describe("owner candidates (G2, D-067)", () => {
  const candidate = { employeeId: ID, name: "Asha Rao", departmentName: "Sales" };

  it("a candidate carries exactly id, name and department name: no directory data", () => {
    expect(OWNER_CANDIDATE_KEYS).toEqual(["employeeId", "name", "departmentName"]);
    expect(Object.keys(ownerCandidateSchema.shape).sort()).toEqual(
      [...OWNER_CANDIDATE_KEYS].sort(),
    );
    expect(ownerCandidateSchema.parse(candidate)).toEqual(candidate);
    expect(
      ownerCandidateSchema.parse({ ...candidate, departmentName: null }).departmentName,
    ).toBeNull();
    for (const extra of [
      "email",
      "phone",
      "status",
      "permissions",
      "primaryDepartmentId",
      "userId",
    ]) {
      expect(ownerCandidateSchema.safeParse({ ...candidate, [extra]: "x" }).success).toBe(false);
    }
  });

  it("the list is a page result of candidates", () => {
    const page = { items: [candidate], page: 1, pageSize: 25, total: 1 };
    expect(ownerCandidateListSchema.parse(page)).toEqual(page);
    expect(
      ownerCandidateListSchema.safeParse({ ...page, items: [{ ...candidate, email: "a@b.c" }] })
        .success,
    ).toBe(false);
  });

  it("query: optional trimmed q, page defaults, nothing else accepted", () => {
    expect(ownerCandidateQuerySchema.parse({})).toEqual({ page: 1, pageSize: 25 });
    expect(ownerCandidateQuerySchema.parse({ q: "  asha ", page: "2" })).toEqual({
      q: "asha",
      page: 2,
      pageSize: 25,
    });
    expect(ownerCandidateQuerySchema.safeParse({ q: "" }).success).toBe(false);
    expect(ownerCandidateQuerySchema.safeParse({ q: "x".repeat(101) }).success).toBe(false);
    for (const widen of [{ departmentId: ID2 }, { includeInactive: "true" }, { scope: "all" }]) {
      expect(ownerCandidateQuerySchema.safeParse(widen).success).toBe(false);
    }
  });
});
