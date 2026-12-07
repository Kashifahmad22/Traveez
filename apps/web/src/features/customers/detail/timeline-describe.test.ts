import type { TimelineItem } from "@ghar/contracts";
import { describe, expect, it } from "vitest";
import { describeTimelineItem } from "./timeline-describe";

const REQ = "0193a9f2-6c1e-7b3a-9f00-000000000004";
const asha = { employeeId: "0193a9f2-6c1e-7b3a-9f00-000000000001", name: "Asha Rao" };
const ravi = { employeeId: "0193a9f2-6c1e-7b3a-9f00-000000000002", name: "Ravi Menon" };
const envelope = {
  id: "0193a9f2-6c1e-7b3a-9f00-0000000000a1",
  occurredAt: "2026-12-07T08:30:00.000Z",
  actor: asha,
  enquiryId: null,
};
const item = (t: Omit<TimelineItem, keyof typeof envelope>) =>
  ({ ...envelope, ...t }) as TimelineItem;

describe("describeTimelineItem", () => {
  it("describes every CRM-2-BE event type", () => {
    const cases: [TimelineItem, string][] = [
      [
        item({
          type: "customer.created",
          data: { displayName: "Meera Kapoor", type: "CORPORATE" },
        }),
        "Created the customer Meera Kapoor (Corporate)",
      ],
      [
        item({
          type: "customer.updated",
          data: { changedFields: ["displayName", "phones", "gstin"] },
        }),
        "Updated name, phone numbers and GSTIN",
      ],
      [item({ type: "customer.updated", data: { changedFields: ["email"] } }), "Updated email"],
      [item({ type: "customer.archived", data: {} }), "Archived the customer"],
      [item({ type: "customer.restored", data: {} }), "Restored the customer"],
      [
        item({ type: "customer.owner_changed", data: { from: asha, to: ravi } }),
        "Changed the owner from Asha Rao to Ravi Menon",
      ],
      [
        item({ type: "customer.owner_changed", data: { from: null, to: ravi } }),
        "Made Ravi Menon the owner",
      ],
      [
        item({ type: "customer.access_requested", data: { requestId: REQ, requester: ravi } }),
        "Ravi Menon requested access",
      ],
      [
        item({ type: "customer.access_approved", data: { requestId: REQ, requester: ravi } }),
        "Approved access for Ravi Menon",
      ],
      [
        item({ type: "customer.access_rejected", data: { requestId: REQ, requester: ravi } }),
        "Declined access for Ravi Menon",
      ],
      [
        item({ type: "customer.access_cancelled", data: { requestId: REQ, requester: ravi } }),
        "Ravi Menon withdrew their access request",
      ],
    ];
    for (const [i, text] of cases) expect(describeTimelineItem(i), i.type).toBe(text);
  });

  it("types without a description yet show a neutral line and never their data", () => {
    const note = item({
      type: "note.created",
      data: { noteId: REQ, visibility: "PRIVATE", excerpt: "secret excerpt" },
    });
    expect(describeTimelineItem(note)).toBe("Activity recorded");
  });
});
