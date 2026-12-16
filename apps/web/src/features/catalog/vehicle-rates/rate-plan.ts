import type { TRANSPORT_CHARGE_BASES } from "@ghar/contracts";
import {
  ALL_DAYS,
  CURRENCY_EXPONENTS,
  TRANSPORT_CHARGE_TYPES,
  TRANSPORT_RATE_BASES,
  reviseTransportRateRequestSchema,
  transportRateInputSchema,
  type CurrencyCode,
  type TransportRate,
  type TransportRateBasis,
  type TransportRateInput,
} from "@ghar/contracts";
import { minorToInputText, parseCurrencyAmount } from "@/features/quotations/money";

/**
 * SUP-3 transport rate form, planned before anything is sent. Typed rupee amounts become minor-unit strings
 * here (the only arithmetic is text to integer); the contract schema decides the rest. Fields the chosen basis
 * does not use are sent as null, never with a value. Charges carry an amount unless they are at actuals.
 */

export type ChargeType = (typeof TRANSPORT_CHARGE_TYPES)[number];
export type ChargeBasis = (typeof TRANSPORT_CHARGE_BASES)[number];

export interface ChargeFormValues {
  type: ChargeType;
  basis: ChargeBasis;
  /** Rupees typed; ignored when the basis is at actuals. */
  amount: string;
  /** Only for OTHER. */
  name: string;
}

export interface RateFormValues {
  basis: TransportRateBasis;
  name: string;
  routeFrom: string;
  routeTo: string;
  validFrom: string;
  validTo: string;
  days: number[];
  currency: CurrencyCode;
  amount: string;
  includedKm: string;
  extraKmPrice: string;
  minKmPerDay: string;
  taxInclusive: boolean;
  charges: ChargeFormValues[];
  /** Revise only: why the rate changes. */
  reason: string;
}

/** Error text by form key: a field name, `charges.<n>.<field>`, or `charges` for the list as a whole. */
export type RateErrors = Record<string, string>;
export type RatePlan =
  { ok: true; body: TransportRateInput } | { ok: false; errors: RateErrors; message?: string };

export const CHARGE_TYPE_LABELS: Record<ChargeType, string> = {
  DRIVER_ALLOWANCE: "Driver allowance",
  NIGHT_CHARGE: "Night charge",
  TOLL: "Toll",
  PARKING: "Parking",
  STATE_PERMIT: "State permit",
  OTHER: "Other",
};

export const CHARGE_BASIS_LABELS: Record<ChargeBasis, string> = {
  PER_DAY: "Per day",
  PER_NIGHT: "Per night",
  PER_TRIP: "Per trip",
  AT_ACTUALS: "At actuals",
};

export const BASIS_LABELS: Record<TransportRateBasis, string> = {
  PER_DAY: "Per day",
  PER_KM: "Per km",
  PER_TRANSFER: "Per transfer",
  PACKAGE: "Package",
};

/** What the amount means for each basis, as shown after the amount in lists. */
export const BASIS_UNIT: Record<TransportRateBasis, string> = {
  PER_DAY: "per day",
  PER_KM: "per km",
  PER_TRANSFER: "per transfer",
  PACKAGE: "for the package",
};

interface BasisShape {
  /** "required" for a transfer; "optional" for a package; "none" otherwise. */
  route: "none" | "optional" | "required";
  includedKm: boolean;
  extraKmPrice: boolean;
  minKmPerDay: boolean;
  amountHint: string;
}

const BASIS_SHAPE: Record<TransportRateBasis, BasisShape> = {
  PER_DAY: {
    route: "none",
    includedKm: true,
    extraKmPrice: true,
    minKmPerDay: false,
    amountHint: "Net per day for the vehicle",
  },
  PER_KM: {
    route: "none",
    includedKm: false,
    extraKmPrice: false,
    minKmPerDay: true,
    amountHint: "Net per km",
  },
  PER_TRANSFER: {
    route: "required",
    includedKm: false,
    extraKmPrice: false,
    minKmPerDay: false,
    amountHint: "Net per one-way transfer",
  },
  PACKAGE: {
    route: "optional",
    includedKm: true,
    extraKmPrice: true,
    minKmPerDay: false,
    amountHint: "Net for the whole package",
  },
};

export function basisShape(basis: TransportRateBasis): BasisShape {
  return BASIS_SHAPE[basis];
}

export function amountHint(basis: TransportRateBasis, currency: CurrencyCode): string {
  return `${BASIS_SHAPE[basis].amountHint}, in ${currency}.`;
}

/** Weekday chips in display order: ISO 1 (Monday) to 7 (Sunday). */
export const WEEKDAY_SHORTCUTS = {
  everyDay: [...ALL_DAYS],
  weekdays: [1, 2, 3, 4, 5],
  weekends: [6, 7],
} as const;

/** Sorted, unique ISO weekdays, as the contract requires. */
export function normaliseDays(days: readonly number[]): number[] {
  return [...new Set(days)].sort((a, b) => a - b);
}

/** The charge type a new row starts with: the first type not yet listed, so the default is not a duplicate. */
export function firstUnusedChargeType(charges: readonly ChargeFormValues[]): ChargeType {
  const used = new Set(charges.map((c) => c.type));
  return TRANSPORT_CHARGE_TYPES.find((type) => !used.has(type)) ?? TRANSPORT_CHARGE_TYPES[0];
}

export function emptyChargeValues(type: ChargeType = "DRIVER_ALLOWANCE"): ChargeFormValues {
  return { type, basis: "PER_DAY", amount: "", name: "" };
}

export function emptyRateValues(defaults: { validFrom: string; validTo: string }): RateFormValues {
  return {
    basis: "PER_DAY",
    name: "",
    routeFrom: "",
    routeTo: "",
    validFrom: defaults.validFrom,
    validTo: defaults.validTo,
    days: [...ALL_DAYS],
    currency: "INR",
    amount: "",
    includedKm: "",
    extraKmPrice: "",
    minKmPerDay: "",
    taxInclusive: false,
    charges: [],
    reason: "",
  };
}

/** A revision starts from the row: every field is filled from it, amounts as plain text. */
export function rateValues(row: TransportRate): RateFormValues {
  const exponent = CURRENCY_EXPONENTS[row.currency];
  const text = (wire: string | null) => (wire === null ? "" : minorToInputText(wire, exponent));
  const num = (value: number | null) => (value === null ? "" : String(value));
  return {
    basis: row.basis,
    name: row.name,
    routeFrom: row.routeFrom ?? "",
    routeTo: row.routeTo ?? "",
    validFrom: row.validFrom,
    validTo: row.validTo,
    days: [...row.days],
    currency: row.currency,
    amount: text(row.amountMinor),
    includedKm: num(row.includedKm),
    extraKmPrice: text(row.extraKmMinor),
    minKmPerDay: num(row.minKmPerDay),
    taxInclusive: row.taxInclusive,
    charges: row.charges.map((c) => ({
      type: c.type,
      basis: c.basis,
      amount: text(c.amountMinor),
      name: c.label ?? "",
    })),
    reason: "",
  };
}

const FIELD_BY_KEY: Readonly<Record<string, string>> = {
  basis: "basis",
  name: "name",
  routeFrom: "routeFrom",
  routeTo: "routeTo",
  validFrom: "validFrom",
  validTo: "validTo",
  days: "days",
  currency: "currency",
  amountMinor: "amount",
  includedKm: "includedKm",
  extraKmMinor: "extraKmPrice",
  minKmPerDay: "minKmPerDay",
  taxInclusive: "taxInclusive",
  charges: "charges",
};

const CHARGE_FIELD_BY_KEY: Readonly<Record<string, string>> = {
  type: "type",
  basis: "basis",
  amountMinor: "amount",
  label: "name",
};

/** Where a schema issue belongs on the form, or undefined when no field shows it. */
function issueKey(path: readonly PropertyKey[]): string | undefined {
  const [head, index, key] = path;
  if (head === "charges") {
    if (typeof index !== "number") return "charges";
    const field = typeof key === "string" ? CHARGE_FIELD_BY_KEY[key] : undefined;
    return field === undefined ? undefined : `charges.${index}.${field}`;
  }
  const last = path.at(-1);
  return typeof last === "string" ? FIELD_BY_KEY[last] : undefined;
}

function parseKm(text: string): { ok: true; value: number } | { ok: false; message: string } {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return { ok: false, message: "Enter whole kilometres, such as 80." };
  return { ok: true, value: Number(trimmed) };
}

/** Checks the whole rate with the contract schema after the form-level rules; returns the body or the errors. */
export function planTransportRate(values: RateFormValues): RatePlan {
  const errors: RateErrors = {};
  const shape = BASIS_SHAPE[values.basis];
  const name = values.name.trim();
  const routeFrom = values.routeFrom.trim();
  const routeTo = values.routeTo.trim();

  if (name === "") errors.name = "Enter a name, such as Winter local or North Goa sightseeing.";
  if (values.validFrom === "") errors.validFrom = "Choose the first date.";
  if (values.validTo === "") errors.validTo = "Choose the last date.";
  if (values.days.length === 0) errors.days = "Choose at least one day of the week.";

  if (values.amount.trim() === "") errors.amount = "Enter an amount, or 0.";
  let amountMinor: string | null = null;
  if (errors.amount === undefined) {
    const parsed = parseCurrencyAmount(values.amount, values.currency);
    if (parsed.ok) amountMinor = parsed.value;
    else errors.amount = parsed.message;
  }

  if (shape.route === "required") {
    if (routeFrom === "") errors.routeFrom = "Enter where the transfer starts.";
    if (routeTo === "") errors.routeTo = "Enter where the transfer ends.";
  } else if (shape.route === "optional" && (routeFrom === "") !== (routeTo === "")) {
    errors.routeTo = "Give both route ends or neither.";
  }

  let includedKm: number | null = null;
  if (shape.includedKm && values.includedKm.trim() !== "") {
    const parsed = parseKm(values.includedKm);
    if (parsed.ok) includedKm = parsed.value;
    else errors.includedKm = parsed.message;
  }
  let minKmPerDay: number | null = null;
  if (shape.minKmPerDay && values.minKmPerDay.trim() !== "") {
    const parsed = parseKm(values.minKmPerDay);
    if (parsed.ok) minKmPerDay = parsed.value;
    else errors.minKmPerDay = parsed.message;
  }
  let extraKmMinor: string | null = null;
  if (shape.extraKmPrice && values.extraKmPrice.trim() !== "") {
    const parsed = parseCurrencyAmount(values.extraKmPrice, values.currency);
    if (parsed.ok) extraKmMinor = parsed.value;
    else errors.extraKmPrice = parsed.message;
  }

  const charges = values.charges.map((row, index) => {
    let chargeAmount: string | null = null;
    if (row.basis !== "AT_ACTUALS") {
      if (row.amount.trim() === "") errors[`charges.${index}.amount`] = "Enter an amount, or 0.";
      else {
        const parsed = parseCurrencyAmount(row.amount, values.currency);
        if (parsed.ok) chargeAmount = parsed.value;
        else errors[`charges.${index}.amount`] = parsed.message;
      }
    }
    const out: {
      type: ChargeType;
      basis: ChargeBasis;
      amountMinor: string | null;
      label?: string;
    } = { type: row.type, basis: row.basis, amountMinor: chargeAmount };
    if (row.type === "OTHER") {
      const label = row.name.trim();
      if (label === "") errors[`charges.${index}.name`] = "Name this charge.";
      else out.label = label;
    }
    return out;
  });

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const candidate = {
    basis: values.basis,
    name,
    routeFrom: shape.route === "none" || routeFrom === "" ? null : routeFrom,
    routeTo: shape.route === "none" || routeTo === "" ? null : routeTo,
    validFrom: values.validFrom,
    validTo: values.validTo,
    days: normaliseDays(values.days),
    currency: values.currency,
    amountMinor,
    includedKm,
    extraKmMinor,
    minKmPerDay,
    charges,
    taxInclusive: values.taxInclusive,
  };
  const parsed = transportRateInputSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, body: parsed.data };

  const fieldErrors: RateErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issueKey(issue.path);
    if (key !== undefined) fieldErrors[key] ??= issue.message;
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
  const parsed = reviseTransportRateRequestSchema.shape.reason.safeParse(reason.trim());
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, message: "Give the reason for the change, 5 to 500 characters." };
}

export interface BasisGroup {
  basis: TransportRateBasis;
  label: string;
  rows: TransportRate[];
}

/** Rows grouped by basis, in the basis order of the contract; rows keep the server's order inside a group. */
export function groupRatesByBasis(items: readonly TransportRate[]): BasisGroup[] {
  return TRANSPORT_RATE_BASES.map((basis) => ({
    basis,
    label: BASIS_LABELS[basis],
    rows: items.filter((row) => row.basis === basis),
  })).filter((group) => group.rows.length > 0);
}
