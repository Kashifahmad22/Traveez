import { describe, expect, it } from "vitest";
import type { TimelineItem } from "@ghar/contracts";
import { describeTimelineItem } from "@/features/customers/detail/timeline-describe";
import {
  enquiryCreated,
  enquiryOwnerChanged,
  enquiryStatusChanged,
  enquiryUpdated,
} from "@/test/enquiry-fixtures";

describe("timeline sentences for enquiry events", () => {
  it("names the status an enquiry was created with", () => {
    expect(describeTimelineItem(enquiryCreated())).toBe("Created an enquiry (New)");
  });

  it("gives the status labels and the lost reason label", () => {
    expect(describeTimelineItem(enquiryStatusChanged())).toBe(
      "Changed the enquiry status from New to Lost (Price)",
    );
  });

  it("leaves the lost reason out when the status is not LOST", () => {
    const item = enquiryStatusChanged({
      data: {
        enquiryId: "01970000-0000-7000-8000-0000000001f4",
        from: "NEW",
        to: "QUALIFIED",
        reason: null,
      },
    } as Partial<TimelineItem>);
    expect(describeTimelineItem(item)).toBe("Changed the enquiry status from New to Qualified");
  });

  it("names the old and new owner of an enquiry", () => {
    expect(describeTimelineItem(enquiryOwnerChanged())).toBe(
      "Changed the enquiry owner from Asha Verma to Ravi Kumar",
    );
  });

  it("names the fields that changed, in words, without any values", () => {
    expect(describeTimelineItem(enquiryUpdated(["budgetPaise", "travelStart", "priority"]))).toBe(
      "Updated the enquiry: budget, travel dates and priority",
    );
  });
});
