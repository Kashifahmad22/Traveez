import type { AuditEvent } from "@ghar/contracts";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format-date";
import { shortId } from "../shared/short-id";
import { AuditDetailDialog } from "./audit-detail-dialog";
import { actorLabel, CATEGORY_LABELS, humanizeAction } from "./audit-model";

/**
 * Audit rows exactly as the API returned them. Used by the audit log and by the access review's
 * permission history, so both screens render an event the same way.
 */
export function AuditEventList({ events }: { events: readonly AuditEvent[] }) {
  const [selected, setSelected] = useState<AuditEvent | undefined>();

  return (
    <>
      <div className="overflow-x-auto rounded-md border border-border bg-surface">
        <table className="w-full min-w-[800px] text-left text-sm">
          <caption className="sr-only">Audit events</caption>
          <thead className="bg-muted text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                When
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Action
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Category
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Actor
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Entity
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Reason
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                <span className="sr-only">Details</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => {
              const action = humanizeAction(event.action);
              return (
                <tr key={event.id} className="border-t border-border align-top">
                  <td className="px-3 py-2 whitespace-nowrap">{formatDateTime(event.at)}</td>
                  <td className="px-3 py-2">{action}</td>
                  <td className="px-3 py-2">
                    <Badge>{CATEGORY_LABELS[event.category]}</Badge>
                  </td>
                  <td className="px-3 py-2">{actorLabel(event)}</td>
                  <td className="px-3 py-2">
                    {event.entityType}
                    {event.entityId ? (
                      <span
                        title={event.entityId}
                        className="ml-1 font-mono text-xs text-muted-foreground"
                      >
                        {shortId(event.entityId)}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{event.reason ?? "—"}</td>
                  <td className="px-3 py-2">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Details: ${action} at ${formatDateTime(event.at)}`}
                      onClick={() => setSelected(event)}
                    >
                      Details
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {selected ? (
        <AuditDetailDialog event={selected} onClose={() => setSelected(undefined)} />
      ) : null}
    </>
  );
}
