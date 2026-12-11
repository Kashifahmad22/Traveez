import type { DashboardCrmEnquiries, DashboardCrmFollowUps } from "@ghar/contracts";
import { Link } from "react-router";
import {
  enquiryCreatedSinceLink,
  enquiryStageLink,
  followUpsDueLink,
  formatCount,
  scopeLabel,
} from "../dashboard-model";

const LINK_CLASS =
  "tabular-nums text-lg font-semibold text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring";

/** One figure that opens the list it counts. Only rendered for figures the API returned. */
function LinkFigure({ label, value, to }: { label: string; value: number; to: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>
        <Link to={to} className={LINK_CLASS}>
          {formatCount(value)}
        </Link>
      </dd>
    </div>
  );
}

/** Enquiry figures exactly as the API returned them; each links to the list with the same filter. */
export function CrmEnquiries({ enquiries }: { enquiries: DashboardCrmEnquiries }) {
  return (
    <section
      aria-labelledby="dashboard-crm-enquiries-heading"
      className="rounded-md border border-border bg-surface p-4"
    >
      <h3 id="dashboard-crm-enquiries-heading" className="text-sm font-semibold text-foreground">
        Enquiries
      </h3>
      <p className="text-xs text-muted-foreground">Scope: {scopeLabel(enquiries.scope)}</p>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <LinkFigure label="Leads" value={enquiries.leads} to={enquiryStageLink("lead")} />
        <LinkFigure label="Active" value={enquiries.active} to={enquiryStageLink("active")} />
        <LinkFigure
          label="Created this month"
          value={enquiries.createdThisMonth}
          to={enquiryCreatedSinceLink(enquiries.monthStart)}
        />
      </dl>
    </section>
  );
}

/** The caller's own open follow-ups due today or overdue (IST), each linking to the matching filter. */
export function CrmFollowUps({ followUps }: { followUps: DashboardCrmFollowUps }) {
  return (
    <section
      aria-labelledby="dashboard-crm-followups-heading"
      className="rounded-md border border-border bg-surface p-4"
    >
      <h3 id="dashboard-crm-followups-heading" className="text-sm font-semibold text-foreground">
        My follow-ups
      </h3>
      <dl className="mt-3 grid grid-cols-2 gap-3">
        <LinkFigure label="Due today" value={followUps.dueToday} to={followUpsDueLink("today")} />
        <LinkFigure label="Overdue" value={followUps.overdue} to={followUpsDueLink("overdue")} />
      </dl>
    </section>
  );
}
