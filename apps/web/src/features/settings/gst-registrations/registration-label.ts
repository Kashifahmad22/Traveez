import type { GstRegistration } from "@ghar/contracts";
import { stateLabel } from "@/features/invoices/state-codes";
import { formatCalendarDate } from "@/lib/format-date";

/** "GSTIN 27AAAAA0000A1Z5 · 27 Maharashtra" or, without a GSTIN, the state alone. */
export function registrationLabel(registration: GstRegistration): string {
  const gstin = registration.gstin ?? "No GSTIN";
  return `${gstin} · ${stateLabel(registration.stateCode)}`;
}

/** "from 01 Apr 2026 to 31 Mar 2027", or "from 01 Apr 2026" while open-ended. */
export function registrationPeriod(registration: GstRegistration): string {
  const from = `from ${formatCalendarDate(registration.effectiveFrom)}`;
  return registration.effectiveTo
    ? `${from} to ${formatCalendarDate(registration.effectiveTo)}`
    : from;
}

/** The address on one line, or null when none has been entered. */
export function registrationAddressLine(registration: GstRegistration): string | null {
  const a = registration.address;
  if (!a) return null;
  return [a.line1, a.line2, a.city, a.pincode].filter((p): p is string => !!p).join(", ");
}
