/**
 * Header values of an itinerary (ENG-2-BE): the wire form the PATCH compares and writes, and the date
 * rules that apply to the merged values (the contract checks them only when both dates are in one
 * request; the stored values are checked here too).
 */
import type { z } from "zod";
import type { updateItineraryRequestSchema } from "@ghar/contracts";
import { InvalidInputException } from "../access/exceptions";
import type { Prisma } from "../generated/prisma/client";

export type UpdateItineraryRequest = z.output<typeof updateItineraryRequestSchema>;

const DAY_MS = 86_400_000;

/** The editable header fields, in wire form (dates as YYYY-MM-DD). */
export interface HeaderWire {
  title: string;
  destinations: string[];
  travelStart: string | null;
  travelEnd: string | null;
  nights: number;
  adults: number;
  childAges: number[];
  infants: number;
  summary: string | null;
  inclusions: string[];
  exclusions: string[];
}

export const HEADER_FIELDS = [
  "title",
  "destinations",
  "travelStart",
  "travelEnd",
  "nights",
  "adults",
  "childAges",
  "infants",
  "summary",
  "inclusions",
  "exclusions",
] as const satisfies readonly (keyof HeaderWire)[];
export type HeaderField = (typeof HEADER_FIELDS)[number];

/** `YYYY-MM-DD` of a DATE column (UTC midnight), or null. */
export function wireDate(d: Date | null): string | null {
  return d === null ? null : d.toISOString().slice(0, 10);
}

/** The DATE column value of a wire date (UTC midnight), or null. */
export function dbDate(s: string | null): Date | null {
  return s === null ? null : new Date(`${s}T00:00:00.000Z`);
}

export function headerWire(r: {
  title: string;
  destinations: readonly string[];
  travelStart: Date | null;
  travelEnd: Date | null;
  nights: number;
  adults: number;
  childAges: readonly number[];
  infants: number;
  summary: string | null;
  inclusions: readonly string[];
  exclusions: readonly string[];
}): HeaderWire {
  return {
    title: r.title,
    destinations: [...r.destinations],
    travelStart: wireDate(r.travelStart),
    travelEnd: wireDate(r.travelEnd),
    nights: r.nights,
    adults: r.adults,
    childAges: [...r.childAges],
    infants: r.infants,
    summary: r.summary,
    inclusions: [...r.inclusions],
    exclusions: [...r.exclusions],
  };
}

/** The request's fields that are present (absent keeps the stored value; null clears a nullable one). */
export function requestedHeader(b: UpdateItineraryRequest): Partial<HeaderWire> {
  const out: Partial<HeaderWire> = {};
  if (b.title !== undefined) out.title = b.title;
  if (b.destinations !== undefined) out.destinations = b.destinations;
  if (b.travelStart !== undefined) out.travelStart = b.travelStart;
  if (b.travelEnd !== undefined) out.travelEnd = b.travelEnd;
  if (b.nights !== undefined) out.nights = b.nights;
  if (b.adults !== undefined) out.adults = b.adults;
  if (b.childAges !== undefined) out.childAges = b.childAges;
  if (b.infants !== undefined) out.infants = b.infants;
  if (b.summary !== undefined) out.summary = b.summary;
  if (b.inclusions !== undefined) out.inclusions = b.inclusions;
  if (b.exclusions !== undefined) out.exclusions = b.exclusions;
  return out;
}

/** 400 when the merged dates are out of order, or the nights do not match them (both dates set). */
export function checkHeaderDates(
  h: Pick<HeaderWire, "travelStart" | "travelEnd" | "nights">,
): void {
  if (h.travelStart === null || h.travelEnd === null) return;
  const days = Math.round(
    (new Date(`${h.travelEnd}T00:00:00.000Z`).getTime() -
      new Date(`${h.travelStart}T00:00:00.000Z`).getTime()) /
      DAY_MS,
  );
  if (days < 0) {
    throw new InvalidInputException([
      { path: "travelEnd", code: "invalid", message: "Ends before it starts" },
    ]);
  }
  if (days !== h.nights) {
    throw new InvalidInputException([
      { path: "nights", code: "invalid", message: "Does not match the dates" },
    ]);
  }
}

/** Prisma values for the changed header fields only. */
export function prismaHeader(
  next: HeaderWire,
  changed: readonly HeaderField[],
): Prisma.ItineraryUncheckedUpdateManyInput {
  const data: Record<string, unknown> = {};
  for (const f of changed) {
    data[f] = f === "travelStart" || f === "travelEnd" ? dbDate(next[f]) : next[f];
  }
  return data as Prisma.ItineraryUncheckedUpdateManyInput;
}
