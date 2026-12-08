import type {
  DIETARY_NEEDS,
  HOTEL_CATEGORIES,
  INTERACTION_DIRECTIONS,
  INTERACTION_TYPES,
  MEAL_PLANS,
  NOTE_VISIBILITIES,
  ROOM_PREFERENCES,
  TRANSPORT_PREFERENCES,
  TRAVELLER_GENDERS,
  TRAVELLER_RELATIONS,
} from "@ghar/contracts";

/*
 * Display copy for contract enums. The enum values come from @ghar/contracts; these maps are typed
 * against them, so a new enum value fails the typecheck until it has a label.
 */
export const RELATION_LABELS: Record<(typeof TRAVELLER_RELATIONS)[number], string> = {
  SELF: "Self",
  SPOUSE: "Spouse",
  CHILD: "Child",
  PARENT: "Parent",
  SIBLING: "Sibling",
  GRANDPARENT: "Grandparent",
  RELATIVE: "Relative",
  FRIEND: "Friend",
  COLLEAGUE: "Colleague",
  OTHER: "Other",
};

export const GENDER_LABELS: Record<(typeof TRAVELLER_GENDERS)[number], string> = {
  MALE: "Male",
  FEMALE: "Female",
  OTHER: "Other",
};

export const HOTEL_LABELS: Record<(typeof HOTEL_CATEGORIES)[number], string> = {
  BUDGET: "Budget",
  THREE_STAR: "3-star",
  FOUR_STAR: "4-star",
  FIVE_STAR: "5-star",
  LUXURY: "Luxury",
  HOMESTAY: "Homestay",
};

export const ROOM_LABELS: Record<(typeof ROOM_PREFERENCES)[number], string> = {
  DOUBLE: "Double",
  TWIN: "Twin",
  TRIPLE: "Triple",
  FAMILY_ROOM: "Family room",
  SUITE: "Suite",
};

export const MEAL_LABELS: Record<(typeof MEAL_PLANS)[number], string> = {
  EP: "EP (room only)",
  CP: "CP (breakfast)",
  MAP: "MAP (breakfast and one meal)",
  AP: "AP (all meals)",
};

export const DIETARY_LABELS: Record<(typeof DIETARY_NEEDS)[number], string> = {
  VEGETARIAN: "Vegetarian",
  NON_VEGETARIAN: "Non-vegetarian",
  EGGETARIAN: "Eggetarian",
  JAIN: "Jain",
  VEGAN: "Vegan",
  HALAL: "Halal",
  GLUTEN_FREE: "Gluten-free",
};

export const TRANSPORT_LABELS: Record<(typeof TRANSPORT_PREFERENCES)[number], string> = {
  SEDAN: "Sedan",
  SUV: "SUV",
  TEMPO_TRAVELLER: "Tempo traveller",
  MINI_BUS: "Mini bus",
  BUS: "Bus",
};

export const CHANNEL_LABELS: Record<(typeof INTERACTION_TYPES)[number], string> = {
  CALL: "Call",
  WHATSAPP: "WhatsApp",
  EMAIL: "Email",
  MEETING: "Meeting",
  OTHER: "Other",
};

export const DIRECTION_LABELS: Record<(typeof INTERACTION_DIRECTIONS)[number], string> = {
  INBOUND: "Inbound",
  OUTBOUND: "Outbound",
};

export const VISIBILITY_LABELS: Record<(typeof NOTE_VISIBILITIES)[number], string> = {
  PRIVATE: "Private",
  RECORD: "Team",
};
