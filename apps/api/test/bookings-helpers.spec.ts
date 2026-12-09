/**
 * BOOK-001-BE pure helpers: booking numbers (B-<year>-<seq>, at least 4 digits) and the mapping of unique
 * violations of the two conversion indexes to the contract codes.
 */
import { describe, expect, it } from "vitest";
import { bookingNumberSchema } from "@ghar/contracts";
import {
  bookingNumber,
  isBookingUniqueViolation,
  isVersionUniqueViolation,
} from "../src/bookings/booking-lock";

describe("bookingNumber", () => {
  it("pads the sequence to at least four digits and matches the contract format", () => {
    expect(bookingNumber(2026, 1)).toBe("B-2026-0001");
    expect(bookingNumber(2026, 42)).toBe("B-2026-0042");
    expect(bookingNumber(2027, 12345)).toBe("B-2027-12345");
    for (const n of [bookingNumber(2026, 1), bookingNumber(2027, 12345)]) {
      expect(bookingNumberSchema.safeParse(n).success).toBe(true);
    }
  });
});

describe("unique violations of the conversion indexes", () => {
  it("recognises a Prisma P2002 on the one-booking-per-version index", () => {
    const e = {
      code: "P2002",
      message: "Unique constraint failed",
      meta: { target: ["quotationVersionId"] },
    };
    expect(isBookingUniqueViolation(e)).toBe(true);
    expect(isVersionUniqueViolation(e)).toBe(true);
  });

  it("recognises the partial quotation index as the other code", () => {
    const e = {
      code: "P2002",
      message: "Unique constraint failed",
      meta: { target: "Booking_quotationId_live_key" },
    };
    expect(isBookingUniqueViolation(e)).toBe(true);
    expect(isVersionUniqueViolation(e)).toBe(false);
  });

  it("does not map other unique violations (a booking number collision is an error)", () => {
    const e = {
      code: "P2002",
      message: "Unique constraint failed",
      meta: { target: ["organizationId", "number"] },
    };
    expect(isBookingUniqueViolation(e)).toBe(false);
  });

  it("ignores unrelated errors", () => {
    expect(isBookingUniqueViolation(new Error("boom"))).toBe(false);
    expect(isBookingUniqueViolation({ code: "P2025" })).toBe(false);
  });
});
