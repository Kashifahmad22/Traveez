import type { CUSTOMER_TIMELINE_FIELDS, TimelineItem } from "@ghar/contracts";
import { TYPE_LABELS } from "../labels";

type CustomerTimelineField = (typeof CUSTOMER_TIMELINE_FIELDS)[number];

/** Field names as they read inside a sentence ("Updated name and city"). */
const FIELD_LABELS: Record<CustomerTimelineField, string> = {
  type: "customer type",
  displayName: "name",
  email: "email",
  phones: "phone numbers",
  city: "city",
  stateCode: "state",
  country: "country",
  gstin: "GSTIN",
  source: "source",
  tags: "tags",
};

function joinWords(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`;
}

/**
 * One sentence for a timeline item, built only from its strict view (D-068): names, enums and field
 * names. Types the API does not serve yet (CRM-3/4/5) get a neutral line; their data is never shown.
 */
export function describeTimelineItem(item: TimelineItem): string {
  switch (item.type) {
    case "customer.created":
      return `Created the customer ${item.data.displayName} (${TYPE_LABELS[item.data.type]})`;
    case "customer.updated":
      return `Updated ${joinWords(item.data.changedFields.map((f) => FIELD_LABELS[f]))}`;
    case "customer.archived":
      return "Archived the customer";
    case "customer.restored":
      return "Restored the customer";
    case "customer.owner_changed":
      return item.data.from
        ? `Changed the owner from ${item.data.from.name} to ${item.data.to.name}`
        : `Made ${item.data.to.name} the owner`;
    case "customer.access_requested":
      return `${item.data.requester.name} requested access`;
    case "customer.access_approved":
      return `Approved access for ${item.data.requester.name}`;
    case "customer.access_rejected":
      return `Declined access for ${item.data.requester.name}`;
    case "customer.access_cancelled":
      return `${item.data.requester.name} withdrew their access request`;
    default:
      return "Activity recorded";
  }
}
