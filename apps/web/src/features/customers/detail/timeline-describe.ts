import type {
  CUSTOMER_TIMELINE_FIELDS,
  INTERACTION_CHANNELS,
  PreferenceSection,
  TimelineItem,
} from "@ghar/contracts";
import { TYPE_LABELS } from "../labels";
import {
  ENQUIRY_FIELD_LABELS,
  isLostReason,
  LOST_REASON_LABELS,
  STATUS_LABELS,
} from "@/features/enquiries/labels";

type CustomerTimelineField = (typeof CUSTOMER_TIMELINE_FIELDS)[number];

/** Preference sections as they read inside a sentence. */
const PREFERENCE_LABELS: Record<PreferenceSection, string> = {
  hotelCategory: "hotel category",
  roomPreference: "room preference",
  mealPlan: "meal plan",
  dietary: "dietary needs",
  dietaryNotes: "dietary notes",
  transport: "transport",
  interests: "interests",
  remarks: "remarks",
};

/** Channel as it reads after "Logged an inbound ..." (typed against the contract's channel list). */
const CHANNEL_WORDS: Record<(typeof INTERACTION_CHANNELS)[number], string> = {
  CALL: "call",
  WHATSAPP: "WhatsApp message",
  EMAIL: "email",
  MEETING: "meeting",
  OTHER: "interaction",
  SMS: "SMS",
};

/** Task fields as they read inside a sentence ("Updated a task: due date"). */
const TASK_FIELD_LABELS: Record<string, string> = {
  title: "title",
  details: "details",
  dueAt: "due date",
  isPrivate: "privacy",
};

function isPreferenceSection(section: string): section is PreferenceSection {
  return Object.hasOwn(PREFERENCE_LABELS, section);
}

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
    case "customer.preferences_updated": {
      const labels = item.data.changedSections.map((section) =>
        isPreferenceSection(section) ? PREFERENCE_LABELS[section] : "other preferences",
      );
      return `Updated preferences: ${joinWords([...new Set(labels)])}`;
    }
    case "traveller.added":
      return `Added traveller ${item.data.name}`;
    case "traveller.updated":
      return `Updated traveller ${item.data.name}`;
    case "traveller.removed":
      return `Removed traveller ${item.data.name}`;
    case "interaction.logged": {
      const summary = item.data.summary ? `: ${item.data.summary}` : "";
      return `Logged an ${item.data.direction.toLowerCase()} ${CHANNEL_WORDS[item.data.channel]}${summary}`;
    }
    case "note.created":
      return item.data.excerpt ? `Added a note: ${item.data.excerpt}` : "Added a note";
    case "note.updated":
      return item.data.excerpt ? `Updated a note: ${item.data.excerpt}` : "Updated a note";
    case "enquiry.created":
      return `Created an enquiry (${STATUS_LABELS[item.data.status]})`;
    case "enquiry.updated": {
      const labels = item.data.changedFields.map(
        (field) => ENQUIRY_FIELD_LABELS[field] ?? "details",
      );
      return `Updated the enquiry: ${joinWords([...new Set(labels)])}`;
    }
    case "enquiry.status_changed": {
      const reason = isLostReason(item.data.reason)
        ? ` (${LOST_REASON_LABELS[item.data.reason]})`
        : "";
      return `Changed the enquiry status from ${STATUS_LABELS[item.data.from]} to ${STATUS_LABELS[item.data.to]}${reason}`;
    }
    case "enquiry.owner_changed":
      return item.data.from
        ? `Changed the enquiry owner from ${item.data.from.name} to ${item.data.to.name}`
        : `Made ${item.data.to.name} the enquiry owner`;
    case "task.created":
      return `Added a task: ${item.data.title}`;
    case "task.updated": {
      const labels = item.data.changedFields.map((field) => TASK_FIELD_LABELS[field] ?? "details");
      return `Updated a task: ${joinWords([...new Set(labels)])}`;
    }
    case "task.completed":
      return item.data.outcome ? `Completed a task: ${item.data.outcome}` : "Completed a task";
    case "task.cancelled":
      return `Cancelled a task: ${item.data.reason}`;
    case "task.reassigned":
      return item.data.from
        ? `Reassigned a task from ${item.data.from.name} to ${item.data.to.name}`
        : `Assigned a task to ${item.data.to.name}`;
    default:
      return "Activity recorded";
  }
}
