import type { VehicleSummary } from "@ghar/contracts";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/format-date";
import { VEHICLE_TYPE_LABELS } from "../labels";

export interface VehicleResultsProps {
  vehicles: readonly VehicleSummary[];
  detailPath: (vehicleId: string) => string;
}

function StatusBadges({ vehicle }: { vehicle: VehicleSummary }) {
  return (
    <span className="flex flex-wrap gap-1">
      {vehicle.archived ? (
        <Badge tone="danger">Archived</Badge>
      ) : (
        <Badge tone="success">Active</Badge>
      )}
      {vehicle.supplier.archived ? <Badge tone="warning">Vendor archived</Badge> : null}
    </span>
  );
}

/** Desktop table. Every value is shown exactly as the server sent it. */
export function VehicleTable({ vehicles, detailPath }: VehicleResultsProps) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Vehicles</caption>
        <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Vehicle
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Vendor
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Type
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Seats
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Base city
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
          {vehicles.map((vehicle) => (
            <tr key={vehicle.id} className="border-t border-border align-top">
              <td className="px-3 py-2">
                <Link
                  to={detailPath(vehicle.id)}
                  className="font-medium text-accent hover:underline"
                >
                  {vehicle.name}
                </Link>
              </td>
              <td className="px-3 py-2">{vehicle.supplier.name}</td>
              <td className="px-3 py-2">{VEHICLE_TYPE_LABELS[vehicle.vehicleType]}</td>
              <td className="px-3 py-2">{vehicle.seats}</td>
              <td className="px-3 py-2">{vehicle.baseCity}</td>
              <td className="px-3 py-2">
                <StatusBadges vehicle={vehicle} />
              </td>
              <td className="px-3 py-2">{formatDate(vehicle.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Mobile list: one card per vehicle; the name is the link. */
export function VehicleCards({ vehicles, detailPath }: VehicleResultsProps) {
  return (
    <ul className="space-y-3">
      {vehicles.map((vehicle) => (
        <li key={vehicle.id} className="rounded-md border border-border bg-surface p-4">
          <Link to={detailPath(vehicle.id)} className="font-medium text-accent hover:underline">
            {vehicle.name}
          </Link>
          <div className="mt-2 flex flex-wrap gap-1">
            <StatusBadges vehicle={vehicle} />
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {VEHICLE_TYPE_LABELS[vehicle.vehicleType]} · {vehicle.seats} seats · {vehicle.baseCity}
          </p>
          <p className="text-xs text-muted-foreground">
            Vendor: {vehicle.supplier.name} · Updated {formatDate(vehicle.updatedAt)}
          </p>
        </li>
      ))}
    </ul>
  );
}
