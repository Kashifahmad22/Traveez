import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { BOOKING_STATUSES, type BookingSummary } from "@ghar/contracts";
import { Link, useSearchParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { ListPagination } from "@/features/catalog/shared/list-pagination";
import { parsePage, patchParams, pickEnum } from "@/features/catalog/shared/list-params";
import { formatPaiseInr } from "@/features/quotations/money";
import { formatCalendarDate, formatDateTime } from "@/lib/format-date";
import { bookingsApi } from "../api/bookings-api";
import { PaymentStatusBadges } from "../payment-status-badges";
import { BOOKING_STATUS_LABELS, BOOKING_STATUS_TONES } from "../labels";
import { bookingPath } from "../paths";
import { bookingKeys } from "../query-keys";

export const BOOKING_PAGE_SIZE = 25;

/** Trips > Bookings (bookings.view). Filtered by status and paged; the total is the server's count. */
export function BookingListPage() {
  const [params, setParams] = useSearchParams();
  const page = parsePage(params);
  const status = pickEnum(params.get("status"), BOOKING_STATUSES);
  const query = { page, pageSize: BOOKING_PAGE_SIZE, ...(status ? { status } : {}) };

  const list = useQuery({
    queryKey: bookingKeys.list(query),
    queryFn: ({ signal }) => bookingsApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

  return (
    <section className="max-w-6xl space-y-6" aria-labelledby="bookings-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 id="bookings-heading" className="text-2xl font-semibold text-foreground">
          Bookings
        </h1>
        <div className="space-y-2">
          <Label htmlFor="booking-status">Status</Label>
          <Select
            id="booking-status"
            value={status ?? ""}
            onChange={(event) =>
              setParams((prev) =>
                patchParams(prev, { status: event.target.value || undefined, page: undefined }),
              )
            }
          >
            <option value="">All statuses</option>
            {BOOKING_STATUSES.map((value) => (
              <option key={value} value={value}>
                {BOOKING_STATUS_LABELS[value]}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {list.isPending ? <LoadingState label="Loading bookings" /> : null}
      {list.isError ? (
        <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />
      ) : null}
      {list.data ? (
        <div
          aria-busy={list.isPlaceholderData ? true : undefined}
          className={list.isPlaceholderData ? "space-y-4 opacity-60" : "space-y-4"}
        >
          {list.data.items.length === 0 ? (
            <p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              {status
                ? `No ${BOOKING_STATUS_LABELS[status].toLowerCase()} bookings.`
                : "No bookings yet. A booking is created when a customer accepts an approved quotation."}
            </p>
          ) : (
            <BookingTable rows={list.data.items} />
          )}
          <ListPagination
            page={page}
            total={list.data.total}
            pageSize={BOOKING_PAGE_SIZE}
            shown={list.data.items.length}
            onPage={(next) => setParams((prev) => patchParams(prev, { page: String(next) }))}
          />
        </div>
      ) : null}
    </section>
  );
}

function BookingTable({ rows }: { rows: BookingSummary[] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full text-sm">
        <thead className="bg-muted text-left text-xs uppercase text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2">
              Booking
            </th>
            <th scope="col" className="px-3 py-2">
              Customer
            </th>
            <th scope="col" className="px-3 py-2">
              Trip dates
            </th>
            <th scope="col" className="px-3 py-2">
              Travellers
            </th>
            <th scope="col" className="px-3 py-2">
              Total
            </th>
            <th scope="col" className="px-3 py-2">
              Status
            </th>
            <th scope="col" className="px-3 py-2">
              Payment
            </th>
            <th scope="col" className="px-3 py-2">
              Created
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-border align-top">
              <td className="px-3 py-2">
                <Link to={bookingPath(row.id)} className="font-medium text-accent hover:underline">
                  {row.number}
                </Link>
              </td>
              <td className="px-3 py-2">{row.customerName}</td>
              <td className="px-3 py-2">
                {row.travelStart && row.travelEnd
                  ? `${formatCalendarDate(row.travelStart)} to ${formatCalendarDate(row.travelEnd)}`
                  : "Not set"}
              </td>
              <td className="px-3 py-2">{travellerText(row)}</td>
              <td className="px-3 py-2">
                {row.audience === "COMMERCIAL" ? (
                  formatPaiseInr(row.totalPaise)
                ) : (
                  <span className="text-muted-foreground">Not shown</span>
                )}
              </td>
              <td className="px-3 py-2">
                <Badge tone={BOOKING_STATUS_TONES[row.status]}>
                  {BOOKING_STATUS_LABELS[row.status]}
                </Badge>
              </td>
              <td className="px-3 py-2">
                <div className="flex flex-wrap gap-1">
                  <PaymentStatusBadges paymentStatus={row.paymentStatus} />
                </div>
              </td>
              <td className="px-3 py-2">{formatDateTime(row.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function travellerText(row: BookingSummary): string {
  const { adults, children, infants } = row.travellers;
  return `${adults} adult${adults === 1 ? "" : "s"}, ${children} child${children === 1 ? "" : "ren"}, ${infants} infant${infants === 1 ? "" : "s"}`;
}
