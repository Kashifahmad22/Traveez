import type { AuditEvent } from "@ghar/contracts";
import { Dialog } from "@/components/ui/dialog";
import { formatDateTime } from "@/lib/format-date";
import {
  moduleLabel,
  actorLabel,
  CATEGORY_LABELS,
  changedFields,
  formatFieldValue,
  formatJson,
  humanizeAction,
} from "./audit-model";

export interface AuditDetailDialogProps {
  event: AuditEvent;
  onClose: () => void;
}

/**
 * Every field the API returned for one event. before/after are shown as JSON text (never as HTML). The
 * changed-field table appears only when both sides are objects, and never for PERMISSIONS_CHANGED: its
 * change structure is shown as JSON rather than interpreted here.
 */
export function AuditDetailDialog({ event, onClose }: AuditDetailDialogProps) {
  const showChanges = event.action !== "PERMISSIONS_CHANGED";
  const changes = showChanges ? changedFields(event.before, event.after) : undefined;

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={humanizeAction(event.action)}
      description={`${formatDateTime(event.at)} · ${CATEGORY_LABELS[event.category]}`}
    >
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        <Field label="Action" value={event.action} />
        <Field label="Category" value={CATEGORY_LABELS[event.category]} />
        <Field label="Module" value={moduleLabel(event.module)} />
        <Field label="Actor" value={actorLabel(event)} />
        <Field label="Entity type" value={event.entityType} />
        <Field label="Entity id" value={event.entityId ?? "—"} />
        <Field label="Reason" value={event.reason ?? "—"} />
        <Field label="Request id" value={event.requestId ?? "—"} />
      </dl>

      {changes ? (
        <section aria-labelledby="audit-changes-heading" className="mt-5 space-y-2">
          <h3 id="audit-changes-heading" className="text-sm font-semibold text-foreground">
            Changed fields
          </h3>
          {changes.length === 0 ? (
            <p className="text-sm text-muted-foreground">No top-level fields changed.</p>
          ) : (
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Changed fields</caption>
              <thead className="text-muted-foreground">
                <tr>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    Field
                  </th>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    Before
                  </th>
                  <th scope="col" className="py-1 font-medium">
                    After
                  </th>
                </tr>
              </thead>
              <tbody>
                {changes.map((change) => (
                  <tr key={change.key} className="border-t border-border align-top">
                    <th scope="row" className="py-1 pr-3 font-mono text-xs font-normal">
                      {change.key}
                    </th>
                    <td className="whitespace-pre-wrap break-words py-1 pr-3">
                      {formatFieldValue(change.before)}
                    </td>
                    <td className="whitespace-pre-wrap break-words py-1">
                      {formatFieldValue(change.after)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ) : null}

      <JsonBlock title="Before" value={event.before} />
      <JsonBlock title="After" value={event.after} />
    </Dialog>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="font-medium text-foreground">{label}</dt>
      <dd className="break-all text-muted-foreground">{value}</dd>
    </div>
  );
}

function JsonBlock({ title, value }: { title: string; value: unknown }) {
  const headingId = `audit-${title.toLowerCase()}-heading`;
  return (
    <section aria-labelledby={headingId} className="mt-5 space-y-2">
      <h3 id={headingId} className="text-sm font-semibold text-foreground">
        {title}
      </h3>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-xs text-foreground">
        {formatJson(value)}
      </pre>
    </section>
  );
}
