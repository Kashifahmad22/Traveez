/**
 * Display formatting shared by the quotation PDF and the WhatsApp message (QUO-002-BE, D-077). Pure.
 * Amounts arrive as integer-string paise and are formatted with the en-IN grouping of @ghar/money; no
 * floating point touches money. Labels are display text only; no business rule lives here.
 */
import { formatMinor, parseMinor } from "@ghar/money";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** "2027-01-10" → "10 Jan 2027". Anything else is returned unchanged (callers pass contract dates). */
export function formatIsoDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const month = MONTHS[Number(m[2]) - 1];
  if (month === undefined) return iso;
  return `${Number(m[3])} ${month} ${m[1]}`;
}

/** Integer-string paise → "1,23,456.00" (en-IN grouping, two decimals, no symbol). */
export function formatPaise(wire: string): string {
  return formatMinor(parseMinor(wire), 2);
}

/** Basis points → "2.50%" (integer arithmetic only). */
export function formatBps(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const frac = String(bps % 100).padStart(2, "0");
  return `${whole}.${frac}%`;
}

const STAR_LABELS: Record<string, string> = {
  BUDGET: "Budget",
  THREE_STAR: "3-star",
  FOUR_STAR: "4-star",
  FIVE_STAR: "5-star",
  LUXURY: "Luxury",
  HOMESTAY: "Homestay",
};

const MEAL_PLAN_LABELS: Record<string, string> = {
  EP: "EP (room only)",
  CP: "CP (breakfast)",
  MAP: "MAP (breakfast and dinner)",
  AP: "AP (all meals)",
};

const VEHICLE_LABELS: Record<string, string> = {
  SEDAN: "Sedan",
  SUV: "SUV",
  MUV: "MUV",
  TEMPO_TRAVELLER: "Tempo traveller",
  MINI_BUS: "Mini bus",
  BUS: "Bus",
  OTHER: "Vehicle",
};

/** Hotel category code → label; unknown codes are shown as they are. */
export function starLabel(code: string | null): string | null {
  if (code === null) return null;
  return STAR_LABELS[code] ?? code;
}

export function mealPlanLabel(code: string | null): string | null {
  if (code === null) return null;
  return MEAL_PLAN_LABELS[code] ?? code;
}

export function vehicleTypeLabel(code: string): string {
  return VEHICLE_LABELS[code] ?? code;
}
