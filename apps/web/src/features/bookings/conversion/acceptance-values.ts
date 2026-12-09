import {
  ACCEPTANCE_CHANNELS,
  createBookingRequestSchema,
  type CreateBookingRequest,
} from "@ghar/contracts";
import { z } from "zod";

const IST = "Asia/Kolkata";
const NOTE_MAX = 1000;

/**
 * Form model of the acceptance dialog. `acceptedAt` is the datetime-local text, read as Indian Standard
 * Time (the agency's clock), so the instant sent to the server does not depend on the browser's zone.
 * The checkbox is validated here too; the request itself always carries the literal `true`.
 */
export const acceptanceFormSchema = z.object({
  acceptedAt: z.string().min(1, "Enter when the customer accepted."),
  channel: z.enum(ACCEPTANCE_CHANNELS, { error: "Choose how the customer accepted." }),
  note: z.string().max(NOTE_MAX, `Keep the note to ${NOTE_MAX} characters.`),
  customerConfirmed: z.boolean().refine((value) => value, {
    message: "Tick the box to confirm the customer has accepted this version.",
  }),
});
export type AcceptanceFormValues = z.output<typeof acceptanceFormSchema>;
/** Before validation: the channel may still be unchosen. */
export type AcceptanceFormInput = Omit<AcceptanceFormValues, "channel"> & {
  channel: AcceptanceFormValues["channel"] | "";
};

/** `YYYY-MM-DDTHH:mm` in IST for an instant (the datetime-local format). */
export function toIstDateTimeLocal(instant: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/** datetime-local text read as IST → ISO-8601 UTC instant. Null when the text is not a date and time. */
export function istLocalToInstantIso(local: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?$/.exec(local.trim());
  if (!match) return null;
  const date = new Date(`${match[1]}${match[2] ?? ":00"}+05:30`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * The exact request body: { quotationId, versionNo, acceptance }. `note` is left out when it is empty.
 * Throws when the acceptance time cannot be read, which the form prevents by validation first.
 */
export function buildCreateBookingBody(
  values: AcceptanceFormValues,
  quotationId: string,
  versionNo: number,
): CreateBookingRequest {
  const acceptedAt = istLocalToInstantIso(values.acceptedAt);
  if (acceptedAt === null) throw new Error("acceptedAt is not a date and time");
  const note = values.note.trim();
  return createBookingRequestSchema.parse({
    quotationId,
    versionNo,
    acceptance: {
      customerConfirmed: true,
      acceptedAt,
      channel: values.channel,
      ...(note === "" ? {} : { note }),
    },
  });
}
