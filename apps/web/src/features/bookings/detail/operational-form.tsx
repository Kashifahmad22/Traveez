import { zodResolver } from "@hookform/resolvers/zod";
import {
  updateBookingRequestSchema,
  type BookingDetail,
  type UpdateBookingRequest,
} from "@ghar/contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { bookingsApi } from "../api/bookings-api";
import { BookingMutationAlert } from "./booking-mutation-alert";
import { useBookingWrite } from "./use-booking-write";

const OPERATIONAL_FIELDS = ["arrivalDetails", "departureDetails", "operationalNotes"] as const;
type OperationalField = (typeof OPERATIONAL_FIELDS)[number];

const FIELD_COPY: Record<OperationalField, { label: string; hint: string }> = {
  arrivalDetails: { label: "Arrival details", hint: "Flight, train or pick-up details." },
  departureDetails: { label: "Departure details", hint: "Drop-off and return travel details." },
  operationalNotes: { label: "Operational notes", hint: "Internal notes for the operations team." },
};

const formSchema = z.object({
  arrivalDetails: z.string().max(2000, "Keep this under 2,000 characters."),
  departureDetails: z.string().max(2000, "Keep this under 2,000 characters."),
  operationalNotes: z.string().max(2000, "Keep this under 2,000 characters."),
});
type FormValues = z.infer<typeof formSchema>;

/** Trimmed text; an empty field means "clear". */
function normalise(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * The PATCH body: only the fields whose value changed, plus expectedVersion. A field left empty that was
 * already empty is not sent. Exported for tests.
 */
export function operationalPatch(
  booking: Pick<BookingDetail, "version" | OperationalField>,
  values: FormValues,
): UpdateBookingRequest | null {
  const changed: Partial<Record<OperationalField, string | null>> = {};
  for (const field of OPERATIONAL_FIELDS) {
    const next = normalise(values[field]);
    if (next !== booking[field]) changed[field] = next;
  }
  if (Object.keys(changed).length === 0) return null;
  return updateBookingRequestSchema.parse({ expectedVersion: booking.version, ...changed });
}

/** Operational fields. Read-only text without bookings.edit (canEdit false); otherwise a form that sends changes only. */
export function OperationalDetails({ booking }: { booking: BookingDetail }) {
  return (
    <section aria-labelledby="operational-heading" className="space-y-3">
      <h2 id="operational-heading" className="text-lg font-semibold text-foreground">
        Operational details
      </h2>
      {booking.canEdit ? (
        <OperationalForm booking={booking} />
      ) : (
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          {OPERATIONAL_FIELDS.map((field) => (
            <div key={field} className="space-y-1">
              <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {FIELD_COPY[field].label}
              </dt>
              <dd className="whitespace-pre-line text-sm text-foreground">
                {booking[field] ?? <span className="text-muted-foreground">Not set</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function OperationalForm({ booking }: { booking: BookingDetail }) {
  const [message, setMessage] = useState<string | undefined>();
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      arrivalDetails: booking.arrivalDetails ?? "",
      departureDetails: booking.departureDetails ?? "",
      operationalNotes: booking.operationalNotes ?? "",
    },
  });
  const save = useBookingWrite(booking.id, (body: UpdateBookingRequest) =>
    bookingsApi.update(booking.id, body),
  );
  const errors = form.formState.errors;

  const submit = form.handleSubmit((values) => {
    setMessage(undefined);
    const body = operationalPatch(booking, values);
    if (body === null) {
      setMessage("No changes to save.");
      return;
    }
    save.mutate(body, {
      onSuccess: () => form.reset(values),
    });
  });

  return (
    <form noValidate onSubmit={submit} className="space-y-4" aria-label="Operational details">
      {OPERATIONAL_FIELDS.map((field) => (
        <div key={field} className="space-y-2">
          <Label htmlFor={`ops-${field}`}>{FIELD_COPY[field].label}</Label>
          <Textarea
            id={`ops-${field}`}
            rows={3}
            maxLength={2000}
            aria-describedby={`ops-${field}-hint ops-${field}-error`}
            aria-invalid={errors[field] ? true : undefined}
            {...form.register(field)}
          />
          <p id={`ops-${field}-hint`} className="text-xs text-muted-foreground">
            {FIELD_COPY[field].hint} Clear the box to remove it.
          </p>
          <FieldError id={`ops-${field}-error`} message={errors[field]?.message} />
        </div>
      ))}
      {message ? <p className="text-sm text-muted-foreground">{message}</p> : null}
      {save.isError ? <BookingMutationAlert error={save.error} bookingId={booking.id} /> : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving..." : "Save operational details"}
        </Button>
      </div>
    </form>
  );
}
