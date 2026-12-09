import type { HotelSummary } from "@ghar/contracts";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/format-date";
import { HOTEL_CATEGORY_LABELS } from "../labels";

export interface HotelResultsProps {
  hotels: readonly HotelSummary[];
  detailPath: (hotelId: string) => string;
}

function StatusBadges({ hotel }: { hotel: HotelSummary }) {
  return (
    <span className="flex flex-wrap gap-1">
      {hotel.archived ? (
        <Badge tone="danger">Archived</Badge>
      ) : (
        <Badge tone="success">Active</Badge>
      )}
      {hotel.supplier.archived ? <Badge tone="warning">Supplier archived</Badge> : null}
    </span>
  );
}

/** Desktop table. Every value is shown exactly as the server sent it. */
export function HotelTable({ hotels, detailPath }: HotelResultsProps) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Hotel properties</caption>
        <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Hotel
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Supplier
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Category
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              City
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Status
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Updated
            </th>
          </tr>
        </thead>
        <tbody>
          {hotels.map((hotel) => (
            <tr key={hotel.id} className="border-t border-border align-top">
              <td className="px-3 py-2">
                <Link to={detailPath(hotel.id)} className="font-medium text-accent hover:underline">
                  {hotel.name}
                </Link>
              </td>
              <td className="px-3 py-2">{hotel.supplier.name}</td>
              <td className="px-3 py-2">
                {hotel.starCategory ? HOTEL_CATEGORY_LABELS[hotel.starCategory] : "Not set"}
              </td>
              <td className="px-3 py-2">
                {hotel.city}
                {hotel.stateCode ? (
                  <span className="block text-muted-foreground">State {hotel.stateCode}</span>
                ) : null}
              </td>
              <td className="px-3 py-2">
                <StatusBadges hotel={hotel} />
              </td>
              <td className="px-3 py-2">{formatDate(hotel.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Mobile list: one card per hotel; the name is the link. */
export function HotelCards({ hotels, detailPath }: HotelResultsProps) {
  return (
    <ul className="space-y-3">
      {hotels.map((hotel) => (
        <li key={hotel.id} className="rounded-md border border-border bg-surface p-4">
          <Link to={detailPath(hotel.id)} className="font-medium text-accent hover:underline">
            {hotel.name}
          </Link>
          <div className="mt-2 flex flex-wrap gap-1">
            <StatusBadges hotel={hotel} />
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {[hotel.starCategory ? HOTEL_CATEGORY_LABELS[hotel.starCategory] : null, hotel.city]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <p className="text-xs text-muted-foreground">
            Supplier: {hotel.supplier.name} · Updated {formatDate(hotel.updatedAt)}
          </p>
        </li>
      ))}
    </ul>
  );
}
