/**
 * ORC-004: EMPLOYEE_ACCESS §11 cases that cannot run yet because their routes do not exist.
 * They are registered as `todo` (reported, never counted as passing) and are NOT implemented.
 * Each is enabled — converted to a real test against real routes — in the task that ships the
 * module named below. Note: AC-05…AC-09 are already exercised through the access core and the
 * test-only harness routes (test/db/authz.db.spec.ts); that proves the mechanism, not the
 * future production routes, so they stay listed here.
 */
import { describe, it } from "vitest";

const DEFERRED: readonly [id: string, title: string, enabledBy: string][] = [
  ["AC-02", "S1 GET /customers/{id} for S2's customer → 404", "Phase 2 CRM (customers)"],
  ["AC-03", "S1 lists customers with ?ownerId=S2 → only S1-visible records", "Phase 2 CRM"],
  ["AC-04", "S1 PATCH /enquiries/{id} on S2's enquiry → 404", "Phase 2 CRM (enquiries)"],
  [
    "AC-05",
    "T1 GET /hotels, /hotels/{id}, /suppliers/{hotelSupplierId} → 403/403/404",
    "Phase 3 suppliers & hotels",
  ],
  ["AC-06", "H1 GET /transport/vendors, /transport-rates → 403", "Phase 3 transport"],
  ["AC-07", "T1 with suppliers.view=all sees no HOTEL-category suppliers", "Phase 3 suppliers"],
  ["AC-08", "H1 views a hotel not assigned to them (scope assigned) → 404", "Phase 3 hotels"],
  [
    "AC-09",
    "S1 GET /quotations/{id} has no cost/net/margin/markup/supplier keys",
    "Phase 4 quotations",
  ],
  [
    "AC-10",
    "S1 ?view=costing / ?include=lines.cost → 403 or ignored, never leaks",
    "Phase 4 quotations",
  ],
  ["AC-11", "sensitive.hotel_rates alone: hotel line costs only", "Phase 4 quotations"],
  ["AC-12", "customer quotation PDF contains no cost/margin strings", "Phase 4 quotation PDF"],
  [
    "AC-13",
    "discount above max → PENDING_APPROVAL, margin floor not revealed",
    "Phase 4 approvals",
  ],
  ["AC-14", "S1 approves own quotation → 403 (and forbidSelfApproval)", "Phase 4 approvals"],
  [
    "AC-15",
    "booking payments without sensitive.customer_payments: status only",
    "Phase 5 bookings & payments",
  ],
  ["AC-16", "S1 GET /employees/{S2}/performance → 404", "Phase 6 analytics"],
  ["AC-17", "S1 cannot read S2's PRIVATE note on a shared customer", "Phase 2 CRM (notes)"],
  ["AC-21", "dashboard/report counts equal what S1 can list", "Phase 6 analytics"],
  [
    "AC-22",
    "export endpoints: 403 without .export; scoped rows with it",
    "first module with exports",
  ],
  [
    "AC-25",
    "itinerary builder selection endpoints return no rate/supplier/contact keys",
    "Phase 4 itinerary builder",
  ],
];

describe("EMPLOYEE_ACCESS §11 — deferred until their modules exist (not implemented)", () => {
  for (const [id, title, enabledBy] of DEFERRED)
    it.todo(`${id}: ${title} — enabled by ${enabledBy}`);
});
