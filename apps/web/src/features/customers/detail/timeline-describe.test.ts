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

  it("describes every CRM-3 event type from its view only", () => {
    const cases: [TimelineItem, string][] = [
      [
        item({
          type: "customer.preferences_updated",
          data: { changedSections: ["hotelCategory", "interests"] },
        }),
        "Updated preferences: hotel category and interests",
      ],
      [
        item({ type: "customer.preferences_updated", data: { changedSections: ["dietary"] } }),
        "Updated preferences: dietary needs",
      ],
      [
        item({ type: "traveller.added", data: { travellerId: REQ, name: "Anaya Kapoor" } }),
        "Added traveller Anaya Kapoor",
      ],
      [
        item({ type: "traveller.updated", data: { travellerId: REQ, name: "Anaya Kapoor" } }),
        "Updated traveller Anaya Kapoor",
      ],
      [
        item({ type: "traveller.removed", data: { travellerId: REQ, name: "Anaya Kapoor" } }),
        "Removed traveller Anaya Kapoor",
      ],
      [
        item({
          type: "interaction.logged",
          data: {
            interactionId: REQ,
            channel: "WHATSAPP",
            direction: "OUTBOUND",
            summary: "Sent the itinerary",
          },
        }),
        "Logged an outbound WhatsApp message: Sent the itinerary",
      ],
      [
        item({
          type: "interaction.logged",
          data: { interactionId: REQ, channel: "CALL", direction: "INBOUND", summary: null },
        }),
        "Logged an inbound call",
      ],
      [
        item({
          type: "note.created",
          data: { noteId: REQ, visibility: "PRIVATE", excerpt: "Budget is tight" },
        }),
        "Added a note: Budget is tight",
      ],
      [
        item({
          type: "note.updated",
          data: { noteId: REQ, visibility: "RECORD", excerpt: "Prefers aisle seats" },
        }),
        "Updated a note: Prefers aisle seats",
      ],
    ];
    for (const [i, text] of cases) expect(describeTimelineItem(i), i.type).toBe(text);
  });

  it("never prefixes a note excerpt with anything about visibility", () => {
    const text = describeTimelineItem(
      item({
        type: "note.created",
        data: { noteId: REQ, visibility: "PRIVATE", excerpt: "Hello" },
      }),
    );
    expect(text).not.toMatch(/private|team|shared|visible/i);
  });
});

describe("describeTimelineItem task events (CRM-5)", () => {
  it("renders every task.* event from its view data", () => {
    const cases: [TimelineItem, string][] = [
      [
        item({
          type: "task.created",
          data: { taskId: REQ, title: "Call Meera", dueAt: null, assignee: ravi },
        }),
        "Added a task: Call Meera",
      ],
      [
        item({ type: "task.updated", data: { taskId: REQ, changedFields: ["dueAt", "title"] } }),
        "Updated a task: due date and title",
      ],
      [
        item({ type: "task.completed", data: { taskId: REQ, outcome: "Dates confirmed" } }),
        "Completed a task: Dates confirmed",
      ],
      [item({ type: "task.completed", data: { taskId: REQ, outcome: null } }), "Completed a task"],
      [
        item({ type: "task.cancelled", data: { taskId: REQ, reason: "Booked elsewhere" } }),
        "Cancelled a task: Booked elsewhere",
      ],
      [
        item({ type: "task.reassigned", data: { taskId: REQ, from: asha, to: ravi } }),
        "Reassigned a task from Asha Rao to Ravi Menon",
      ],
      [
        item({ type: "task.reassigned", data: { taskId: REQ, from: null, to: ravi } }),
        "Assigned a task to Ravi Menon",
      ],
    ];
    for (const [i, text] of cases) expect(describeTimelineItem(i), i.type).toBe(text);
  });
});
