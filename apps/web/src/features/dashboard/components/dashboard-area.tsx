import { type DashboardSummary, hasPermission, permissionKey } from "@ghar/contracts";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { formatDateTime } from "@/lib/format-date";
import { dashboardApi } from "../api/dashboard-api";
import { dashboardKeys } from "../api/dashboard-keys";
import { DASHBOARD_EMPTY_MESSAGE } from "../dashboard-model";
import { RecentActivity } from "./recent-activity";
import { CrmEnquiries, CrmFollowUps } from "./crm-summary";
import { TeamSummary } from "./team-summary";

/**
 * Dashboard area on Home. Cosmetic gate only: without dashboard.view nothing mounts, so no request is
 * sent. The API enforces every section.
 */
export function DashboardArea() {
  const user = useAuthenticatedUser();
  if (!hasPermission(user, permissionKey("dashboard", "view"))) return null;
  return <DashboardContent />;
}

function DashboardContent() {
  const summary = useQuery({
    queryKey: dashboardKeys.summary,
    queryFn: ({ signal }) => dashboardApi.getSummary(signal),
  });

  let body: ReactNode;
  if (summary.isPending) {
    body = <LoadingState label="Loading dashboard" />;
  } else if (summary.isError && !summary.data) {
    body = <ApiErrorView error={summary.error} onRetry={() => void summary.refetch()} />;
  } else if (summary.data) {
    body = <DashboardSections summary={summary.data} />;
  }

  return (
    <section aria-labelledby="dashboard-heading" className="space-y-3">
      <h2 id="dashboard-heading" className="text-lg font-semibold text-foreground">
        Dashboard
      </h2>
      {body}
    </section>
  );
}

function DashboardSections({ summary }: { summary: DashboardSummary }) {
  const { team, recentActivity, crm } = summary;
  // UI spec v0.5: with no sections, the single empty state and nothing else (no "Updated" line).
  if (!team && !recentActivity && !crm) {
    return (
      <p
        role="status"
        className="rounded-md border border-border bg-surface p-4 text-sm text-muted-foreground"
      >
        {DASHBOARD_EMPTY_MESSAGE}
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        Updated <time dateTime={summary.generatedAt}>{formatDateTime(summary.generatedAt)}</time>
      </p>
      <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
        {team ? <TeamSummary team={team} /> : null}
        {recentActivity ? <RecentActivity items={recentActivity.items} /> : null}
        {crm?.enquiries ? <CrmEnquiries enquiries={crm.enquiries} /> : null}
        {crm?.followUps ? <CrmFollowUps followUps={crm.followUps} /> : null}
      </div>
    </div>
  );
}
