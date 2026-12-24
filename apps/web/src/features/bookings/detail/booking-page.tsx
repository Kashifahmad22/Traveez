import { useQuery } from "@tanstack/react-query";
import { hasPermission, idSchema, permissionKey, type BookingDetail } from "@ghar/contracts";
import { Link, useParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { enquiryPath } from "@/features/itineraries/paths";
import { InvoiceSection } from "@/features/invoices/booking/invoice-section";
import { canSeeInvoices } from "@/features/invoices/permissions";
import { canSeePayments } from "@/features/payments/permissions";
import { PaymentsSection } from "@/features/payments/payments-section";
import { canSeeSchedules } from "@/features/schedules/permissions";
import { InstalmentScheduleSection } from "@/features/schedules/schedule-section";
import { quotationPath } from "@/features/quotations/paths";
import { isApiError } from "@/lib/api/errors";
import { bookingsApi } from "../api/bookings-api";
import { BOOKING_STATUS_LABELS, BOOKING_STATUS_TONES } from "../labels";
import { BOOKING_NOT_FOUND_MESSAGE } from "../messages";
import { BOOKINGS_PATH } from "../paths";
import { bookingKeys } from "../query-keys";
import { AcceptedQuotationView } from "./accepted-quotation-view";
import { AcceptanceFacts, TripFacts } from "./booking-facts";
import { PaymentStatusBadges } from "../payment-status-badges";
import { HistoryList } from "./history-list";
import { OperationalDetails } from "./operational-form";
import { canSeeServices } from "../services/permissions";
import { BookingServicesSection } from "../services/booking-services-section";
import { StatusPanel } from "./status-panel";

/**
 * One booking (BOOK-001). A missing, foreign or out-of-scope id shows the same not-found state. Every control
 * is cosmetic: the API decides what the caller may do (`canEdit`, `allowedTransitions`).
 */
export function BookingPage() {
  const { bookingId = "" } = useParams();
  const validId = idSchema.safeParse(bookingId).success;
  const detail = useQuery({
    queryKey: bookingKeys.detail(bookingId),
    queryFn: ({ signal }) => bookingsApi.get(bookingId, signal),
    enabled: validId,
  });

  if (!validId) return <BookingNotFound />;
  if (detail.isPending) return <LoadingState label="Loading booking" />;
  if (detail.isError) {
    if (isApiError(detail.error) && detail.error.status === 404) return <BookingNotFound />;
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }
  return <BookingView booking={detail.data} />;
}

function BookingNotFound() {
  return (
    <div role="alert" className="mx-auto max-w-md p-6 text-center">
      <h1 className="text-lg font-semibold">{BOOKING_NOT_FOUND_MESSAGE}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        <Link to={BOOKINGS_PATH} className="text-accent hover:underline">
          Back to bookings
        </Link>
      </p>
    </div>
  );
}

function BookingView({ booking }: { booking: BookingDetail }) {
  const user = useAuthenticatedUser();
  const canViewCustomer = hasPermission(user, permissionKey("customers", "view"));
  const canViewEnquiry = hasPermission(user, permissionKey("enquiries", "view"));
  const canViewQuotation = hasPermission(user, permissionKey("quotations", "view"));

  return (
    <section className="max-w-5xl space-y-8" aria-labelledby="booking-heading">
      <Link to={BOOKINGS_PATH} className="text-sm text-accent hover:underline">
        ← Back to bookings
      </Link>
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="booking-heading" className="text-2xl font-semibold text-foreground">
            Booking {booking.number}
          </h1>
          <Badge tone={BOOKING_STATUS_TONES[booking.status]}>
            {BOOKING_STATUS_LABELS[booking.status]}
          </Badge>
          <PaymentStatusBadges paymentStatus={booking.paymentStatus} />
        </div>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Customer</dt>
            <dd>
              {canViewCustomer ? (
                <Link
                  to={`/sales/customers/${booking.customerId}`}
                  className="text-accent hover:underline"
                >
                  {booking.customerName}
                </Link>
              ) : (
                booking.customerName
              )}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Enquiry</dt>
            <dd>
              {canViewEnquiry ? (
                <Link to={enquiryPath(booking.enquiryId)} className="text-accent hover:underline">
                  Open enquiry
                </Link>
              ) : (
                "Enquiry not visible to you"
              )}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Quotation</dt>
            <dd>
              {canViewQuotation ? (
                <Link
                  to={quotationPath(booking.quotationId)}
                  className="text-accent hover:underline"
                >
                  Quotation {booking.quotationNumber} version {booking.versionNo}
                </Link>
              ) : (
                `Quotation ${booking.quotationNumber} version ${booking.versionNo}`
              )}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Owner</dt>
            <dd>{booking.owner.name}</dd>
          </div>
        </dl>
      </header>

      <div className="grid gap-8 lg:grid-cols-2">
        <AcceptanceFacts booking={booking} />
        <TripFacts booking={booking} />
      </div>

      <StatusPanel booking={booking} />
      <OperationalDetails booking={booking} />

      {canSeeServices(user) ? (
        <BookingServicesSection bookingId={booking.id} bookingNumber={booking.number} />
      ) : null}

      {canSeePayments(user) ? <PaymentsSection bookingId={booking.id} /> : null}
      {canSeeInvoices(user) ? (
        <InvoiceSection bookingId={booking.id} bookingNumber={booking.number} />
      ) : null}
      {canSeeSchedules(user) ? <InstalmentScheduleSection bookingId={booking.id} /> : null}

      <section aria-labelledby="accepted-heading" className="space-y-4">
        <h2 id="accepted-heading" className="text-lg font-semibold text-foreground">
          Accepted quotation
        </h2>
        <p className="text-sm text-muted-foreground">
          The version the customer accepted, as it was stored at conversion. It does not change when
          the quotation is revised.
        </p>
        <AcceptedQuotationView accepted={booking.accepted} />
      </section>

      <HistoryList history={booking.history} />
    </section>
  );
}
