import { hasPermission, permissionKey, type QuotationDetail } from "@ghar/contracts";
import { useState } from "react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { BOOKING_STATUS_LABELS, BOOKING_STATUS_TONES } from "../labels";
import { bookingPath } from "../paths";
import { AcceptanceDialog } from "./acceptance-dialog";

/**
 * The "Booking" panel on a quotation (BOOK-001, D-078). Shows the booking this quotation was converted to, or
 * the button that records the customer's acceptance of the latest approved version. Nothing else is offered:
 * when the API says no conversion is possible, the panel stays out of the way. The API checks every rule again.
 */
export function ConversionPanel({ quotation }: { quotation: QuotationDetail }) {
  const user = useAuthenticatedUser();
  const [accepting, setAccepting] = useState(false);
  const { conversion, sharing } = quotation;
  const canViewBooking = hasPermission(user, permissionKey("bookings", "view"));
  const canCreate = hasPermission(user, permissionKey("bookings", "create"));
  const convertibleVersion = conversion.canConvert && sharing !== null && canCreate;

  if (conversion.booking === null && !convertibleVersion) return null;

  const booking = conversion.booking;
  return (
    <section aria-labelledby="booking-panel-heading" className="space-y-3">
      <h2 id="booking-panel-heading" className="text-lg font-semibold text-foreground">
        Booking
      </h2>
      {booking ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-foreground">
          <span>
            Converted to booking {booking.number} (version {booking.versionNo})
          </span>
          <Badge tone={BOOKING_STATUS_TONES[booking.status]}>
            {BOOKING_STATUS_LABELS[booking.status]}
          </Badge>
          {canViewBooking ? (
            <Link to={bookingPath(booking.id)} className="text-accent hover:underline">
              Open booking
            </Link>
          ) : null}
        </div>
      ) : null}
      {convertibleVersion && sharing ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Version {sharing.versionNo} is approved. Once the customer has accepted it, record the
            acceptance to create the booking.
          </p>
          <Button type="button" onClick={() => setAccepting(true)}>
            Record acceptance and create booking
          </Button>
        </div>
      ) : null}
      {accepting && sharing ? (
        <AcceptanceDialog
          quotation={quotation}
          versionNo={sharing.versionNo}
          onClose={() => setAccepting(false)}
        />
      ) : null}
    </section>
  );
}
