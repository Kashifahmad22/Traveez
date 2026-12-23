import { useState, type ReactNode } from "react";
import type { BookingService } from "@ghar/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  SERVICE_CATEGORY_LABELS,
  SERVICE_STATUS_LABELS,
  SERVICE_STATUS_TONES,
  transitionLabel,
} from "./labels";
import { serviceDatesText } from "./summary";
import { ServiceHistory } from "./service-history";
import { isMoveTarget, type MoveTarget, type ServiceDialog } from "./types";

/** The table has eight columns; the moves row spans them all. */
const COLUMN_COUNT = 8;

interface ServiceRowProps {
  service: BookingService;
  busy: boolean;
  /** finance.create and sensitive.supplier_payments: shows "Record supplier bill". Cosmetic; the API decides. */
  canRecordBill: boolean;
  onDialog: (dialog: ServiceDialog) => void;
  onMove: (service: BookingService, to: MoveTarget) => void;
}

const DIALOG_MOVES: Partial<Record<MoveTarget, "confirm" | "failed" | "cancelled">> = {
  CONFIRMED: "confirm",
  FAILED: "failed",
  CANCELLED: "cancelled",
};

/** One service: a data row, then a row with its moves, edit, and expandable history. */
export function ServiceRow({ service, busy, canRecordBill, onDialog, onMove }: ServiceRowProps) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyId = `service-history-${service.id}`;
  const dates = serviceDatesText(service.serviceStart, service.serviceEnd);

  return (
    <tbody className="border-t border-border align-top">
      <tr>
        <td className="px-2 py-2 font-medium">{service.lineNo}</td>
        <td className="px-2 py-2">{SERVICE_CATEGORY_LABELS[service.category]}</td>
        <td className="px-2 py-2">
          {service.description}
          {service.source === "MANUAL" ? (
            <span className="ml-2 text-xs text-muted-foreground">Added by hand</span>
          ) : null}
        </td>
        <td className="px-2 py-2">{service.quantity}</td>
        <td className="px-2 py-2">
          <Badge tone={SERVICE_STATUS_TONES[service.status]}>
            {SERVICE_STATUS_LABELS[service.status]}
          </Badge>
        </td>
        <td className="px-2 py-2">{service.confirmationRef ?? <Muted>No reference</Muted>}</td>
        <td className="px-2 py-2">{service.supplier?.name ?? <Muted>Not set</Muted>}</td>
        <td className="px-2 py-2">{dates ?? <Muted>Not set</Muted>}</td>
      </tr>
      <tr>
        <td colSpan={COLUMN_COUNT} className="px-2 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            {service.allowedTransitions.filter(isMoveTarget).map((to) => {
              const dialogKind = DIALOG_MOVES[to];
              const label = transitionLabel(service.status, to);
              return (
                <Button
                  key={to}
                  type="button"
                  size="sm"
                  variant={to === "CANCELLED" ? "outline" : "default"}
                  disabled={busy}
                  onClick={() =>
                    dialogKind
                      ? onDialog({ kind: dialogKind, serviceId: service.id })
                      : onMove(service, to)
                  }
                >
                  {label}
                </Button>
              );
            })}
            {service.canEdit ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onDialog({ kind: "edit", serviceId: service.id })}
              >
                Edit details
              </Button>
            ) : null}
            {canRecordBill ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onDialog({ kind: "bill", serviceId: service.id })}
              >
                Record supplier bill
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-expanded={historyOpen}
              aria-controls={historyId}
              onClick={() => setHistoryOpen((open) => !open)}
            >
              {historyOpen ? "Hide history" : `History (${service.history.length})`}
            </Button>
          </div>
          {historyOpen ? (
            <div className="mt-2">
              <ServiceHistory id={historyId} history={service.history} />
            </div>
          ) : null}
        </td>
      </tr>
    </tbody>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}
