import type { DashboardTeam } from "@ghar/contracts";
import { formatCount, scopeLabel } from "../dashboard-model";

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums text-foreground">{formatCount(value)}</dd>
    </div>
  );
}

/** Team figures exactly as the API returned them (headcount and invitations). No arithmetic here. */
export function TeamSummary({ team }: { team: DashboardTeam }) {
  const { headcount, invitations } = team;
  return (
    <section
      aria-labelledby="dashboard-team-heading"
      className="rounded-md border border-border bg-surface p-4"
    >
      <h3 id="dashboard-team-heading" className="text-sm font-semibold text-foreground">
        Team
      </h3>
      <p className="text-xs text-muted-foreground">Scope: {scopeLabel(team.scope)}</p>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Figure label="Total employees" value={headcount.total} />
        <Figure label="Active" value={headcount.active} />
        <Figure label="Invited" value={headcount.invited} />
        <Figure label="Suspended" value={headcount.suspended} />
        <Figure label="Deactivated" value={headcount.deactivated} />
      </dl>
      <h4 className="mt-4 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Invitations
      </h4>
      <dl className="mt-2 grid grid-cols-2 gap-3">
        <Figure label="Pending invitations" value={invitations.pending} />
        <Figure label="Expired invitations" value={invitations.expired} />
      </dl>
    </section>
  );
}
