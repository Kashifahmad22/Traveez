import type { DashboardActivityItem } from "@ghar/contracts";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import {
  actorLabel,
  CATEGORY_LABELS,
  humanizeAction,
  moduleLabel,
} from "@/features/admin/audit/audit-model";
import { formatDateTime } from "@/lib/format-date";
import { AUDIT_LOG_PATH, NO_RECENT_ACTIVITY_MESSAGE } from "../dashboard-model";

/**
 * Owner-only recent activity (the API sends the section only to the owner). Shows only the contract's
 * fields; full event details open in the audit log.
 */
export function RecentActivity({ items }: { items: readonly DashboardActivityItem[] }) {
  return (
    <section
      aria-labelledby="dashboard-activity-heading"
      className="rounded-md border border-border bg-surface p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 id="dashboard-activity-heading" className="text-sm font-semibold text-foreground">
          Recent activity
        </h3>
        <Link
          to={AUDIT_LOG_PATH}
          className="rounded-sm text-sm text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          View audit log
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{NO_RECENT_ACTIVITY_MESSAGE}</p>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {items.map((item) => (
            <li key={item.id} className="py-3 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="font-medium text-foreground">{humanizeAction(item.action)}</span>
                <time dateTime={item.at} className="text-xs text-muted-foreground">
                  {formatDateTime(item.at)}
                </time>
              </div>
              <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <div className="flex items-center gap-1">
                  <dt>Category:</dt>
                  <dd>
                    <Badge>{CATEGORY_LABELS[item.category]}</Badge>
                  </dd>
                </div>
                <div className="flex gap-1">
                  <dt>Module:</dt>
                  <dd>{moduleLabel(item.module)}</dd>
                </div>
                <div className="flex gap-1">
                  <dt>Actor:</dt>
                  <dd>{actorLabel(item)}</dd>
                </div>
                <div className="flex gap-1">
                  <dt>Entity:</dt>
                  <dd>{item.entityType}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
