import {
  ALL_DAYS,
  CURRENCY_EXPONENTS,
  MEAL_PLANS,
  rateInputSchema,
  reviseRateRequestSchema,
  type CurrencyCode,
  type HotelRate,
  type RateInput,
} from "@ghar/contracts";
import { minorToInputText, parseCurrencyAmount } from "@/features/quotations/money";
import { MEAL_PLAN_LABELS } from "../labels";

/**
 * Rate form, planned before anything is sent. Typed amounts become minor-unit strings here (the only
 * arithmetic is text → integer); the contract schema decides the rest, including overlap-free dates are checked
 * by the server. Days are sent ascending and without repeats, as the contract requires.
 */

export interface RateFormValues {
  roomCategoryId: string;
  mealPlan: string;
  seasonName: string;
  validFrom: string;
  validTo: string;
  days: number[];
  currency: CurrencyCode;
  singleAmount: string;
  doubleAmount: string;
  extraAdultAmount: string;
  childWithBedAmount: string;
  childNoBedAmount: string;
  taxInclusive: boolean;
  /** "" = not linked to a contract. */
  contractId: string;
  /** Revise only: why the rate changes. */
  reason: string;
}
export type RateField = keyof RateFormValues;
export type RateErrors = Partial<Record<RateField, string>>;
export type RatePlan<T> =
  { ok: true; body: T } | { ok: false; errors: RateErrors; message?: string };

/** Weekday chips in display order: ISO 1 (Monday) to 7 (Sunday). */
export const WEEKDAY_CHIPS: readonly { iso: number; label: string; long: string }[] = [
  { iso: 1, label: "Mon", long: "Monday" },
  { iso: 2, label: "Tue", long: "Tuesday" },
  { iso: 3, label: "Wed", long: "Wednesday" },
  { iso: 4, label: "Thu", long: "Thursday" },
  { iso: 5, label: "Fri", long: "Friday" },
  { iso: 6, label: "Sat", long: "Saturday" },
  { iso: 7, label: "Sun", long: "Sunday" },
];

export const DAY_SHORTCUTS = {
  everyDay: [...ALL_DAYS],
  weekdays: [1, 2, 3, 4, 5],
  weekends: [6, 7],
} as const;

export const RATE_FIELDS: readonly RateField[] = [
  "roomCategoryId",
  "mealPlan",
  "seasonName",
  "validFrom",
  "validTo",
  "days",
  "currency",
  "singleAmount",
  "doubleAmount",
  "extraAdultAmount",
  "childWithBedAmount",
  "childNoBedAmount",
  "taxInclusive",
  "contractId",
  "reason",
];

const AMOUNT_FIELDS = [
  ["singleAmount", "singleMinor"],
  ["doubleAmount", "doubleMinor"],
  ["extraAdultAmount", "extraAdultMinor"],
  ["childWithBedAmount", "childWithBedMinor"],
  ["childNoBedAmount", "childNoBedMinor"],
] as const;
const REQUIRED_AMOUNTS = new Set<RateField>(["singleAmount", "doubleAmount"]);

/** Contract paths → form fields, so a server or schema problem lands on the field the user sees. */
const PATH_TO_FIELD: Readonly<Record<string, RateField>> = {
  roomCategoryId: "roomCategoryId",
  mealPlan: "mealPlan",
  seasonName: "seasonName",
  validFrom: "validFrom",
  validTo: "validTo",
  days: "days",
  currency: "currency",
  taxInclusive: "taxInclusive",
  contractId: "contractId",
  reason: "reason",
  ...Object.fromEntries(AMOUNT_FIELDS.map(([field, path]) => [path, field])),
};

export function emptyRateValues(defaults: {
  roomCategoryId?: string;
  validFrom: string;
  validTo: string;
}): RateFormValues {
  return {
    roomCategoryId: defaults.roomCategoryId ?? "",
    mealPlan: MEAL_PLANS[0],
    seasonName: "",
    validFrom: defaults.validFrom,
    validTo: defaults.validTo,
    days: [...ALL_DAYS],
    currency: "INR",
    singleAmount: "",
    doubleAmount: "",
    extraAdultAmount: "",
    childWithBedAmount: "",
    childNoBedAmount: "",
    taxInclusive: false,
    contractId: "",
    reason: "",
  };
}

/** A revision starts from the row: every field is filled from it, amounts as plain text. */
export function rateValues(row: HotelRate): RateFormValues {
  const exponent = CURRENCY_EXPONENTS[row.currency];
  const text = (wire: string | null) => (wire === null ? "" : minorToInputText(wire, exponent));
  return {
    roomCategoryId: row.roomCategory.id,
    mealPlan: row.mealPlan,
    seasonName: row.seasonName,
    validFrom: row.validFrom,
    validTo: row.validTo,
    days: [...row.days],
    currency: row.currency,
    singleAmount: text(row.singleMinor),
    doubleAmount: text(row.doubleMinor),
    extraAdultAmount: text(row.extraAdultMinor),
    childWithBedAmount: text(row.childWithBedMinor),
    childNoBedAmount: text(row.childNoBedMinor),
    taxInclusive: row.taxInclusive,
    contractId: row.contract?.id ?? "",
    reason: "",
  };
}

/** Sorted, unique ISO weekdays, as the contract requires. */
export function normaliseDays(days: readonly number[]): number[] {
  return [...new Set(days)].sort((a, b) => a - b);
}

export function planRate(values: RateFormValues): RatePlan<RateInput> {
  const errors: RateErrors = {};
  if (values.roomCategoryId === "") errors.roomCategoryId = "Choose a room category.";
  if (values.seasonName.trim() === "")
    errors.seasonName = "Enter a season name, such as Peak season.";
  if (values.validFrom === "") errors.validFrom = "Choose the first date.";
  if (values.validTo === "") errors.validTo = "Choose the last date.";
  if (values.days.length === 0) errors.days = "Choose at least one day of the week.";

  const amounts: Partial<Record<(typeof AMOUNT_FIELDS)[number][0], string | null>> = {};
  for (const [field] of AMOUNT_FIELDS) {
    const text = values[field].trim();
    if (text === "") {
      if (REQUIRED_AMOUNTS.has(field)) errors[field] = "Enter an amount, or 0.";
      amounts[field] = null;
      continue;
    }
    const parsed = parseCurrencyAmount(text, values.currency);
    if (parsed.ok) amounts[field] = parsed.value;
    else errors[field] = parsed.message;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const candidate = {
    roomCategoryId: values.roomCategoryId,
    mealPlan: values.mealPlan,
    seasonName: values.seasonName.trim(),
    validFrom: values.validFrom,
    validTo: values.validTo,
    days: normaliseDays(values.days),
    currency: values.currency,
    singleMinor: amounts.singleAmount ?? null,
    doubleMinor: amounts.doubleAmount ?? null,
    extraAdultMinor: amounts.extraAdultAmount ?? null,
    childWithBedMinor: amounts.childWithBedAmount ?? null,
    childNoBedMinor: amounts.childNoBedAmount ?? null,
    taxInclusive: values.taxInclusive,
    contractId: values.contractId === "" ? null : values.contractId,
  };
  const parsed = rateInputSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, body: parsed.data };
  const fieldErrors: RateErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path.at(-1);
    const field = typeof key === "string" ? PATH_TO_FIELD[key] : undefined;
    if (field !== undefined) fieldErrors[field] ??= issue.message;
  }
  const message =
    Object.keys(fieldErrors).length === 0 ? parsed.error.issues[0]?.message : undefined;
  return message === undefined
    ? { ok: false, errors: fieldErrors }
    : { ok: false, errors: fieldErrors, message };
}

/** The revision reason, checked with the contract's rule (5 to 500 characters). */
export function planReviseReason(
  reason: string,
): { ok: true; value: string } | { ok: false; message: string } {
  const parsed = reviseRateRequestSchema.shape.reason.safeParse(reason.trim());
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, message: "Give the reason for the change, 5 to 500 characters." };
}

export interface RateGroup {
  roomCategoryId: string;
  roomName: string;
  roomArchived: boolean;
  plans: { mealPlan: HotelRate["mealPlan"]; label: string; rows: HotelRate[] }[];
}

/** Rows grouped by room category, then meal plan, in the order the server sent them. */
export function groupRates(items: readonly HotelRate[]): RateGroup[] {
  const groups = new Map<string, RateGroup>();
  for (const row of items) {
    let group = groups.get(row.roomCategory.id);
    if (!group) {
      group = {
        roomCategoryId: row.roomCategory.id,
        roomName: row.roomCategory.name,
        roomArchived: row.roomCategory.archived,
        plans: [],
      };
      groups.set(row.roomCategory.id, group);
    }
    let plan = group.plans.find((p) => p.mealPlan === row.mealPlan);
    if (!plan) {
      plan = { mealPlan: row.mealPlan, label: MEAL_PLAN_LABELS[row.mealPlan], rows: [] };
      group.plans.push(plan);
    }
    plan.rows.push(row);
  }
  return [...groups.values()];
}
