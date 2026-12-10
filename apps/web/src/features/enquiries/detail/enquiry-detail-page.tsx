import { useQuery } from "@tanstack/react-query";
import { hasPermission, idSchema, permissionKey, type EnquiryDetail } from "@ghar/contracts";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { NotesSection } from "@/features/customers/crm/notes/notes-section";
import { AssignmentHistorySection } from "@/features/customers/history/assignment-history-section";
import { TimelineList } from "@/features/customers/detail/customer-timeline";
import { enquiriesApi } from "../api/enquiries-api";
import { enquiryKeys } from "../query-keys";
import { EnquiryBadges } from "../list/enquiry-results";
import { destinationsText } from "../trip-text";
import { enquiryNotesSource } from "../enquiry-notes-source";
import { EnquiryOverview } from "./enquiry-overview";
import { LifecycleControl, PriorityControl, StatusControl } from "./enquiry-controls";
import { ReassignEnquiryDialog } from "./reassign-enquiry-dialog";
import { EnquiryItinerariesSection } from "@/features/itineraries/enquiry/enquiry-itineraries-section";
import { EnquiryQuotationsSection } from "@/features/quotations/enquiry/enquiry-quotations-section";
import { TaskPanel } from "@/features/tasks/panel/task-panel";

/**
 * One enquiry. A missing, out-of-scope or malformed id shows the same not-found state (the API answers 404
 * for all three). Every button follows the server's allowedActions; the API still checks each request.
 */
export function EnquiryDetailPage() {
  const { enquiryId = "" } = useParams();
  const validId = idSchema.safeParse(enquiryId).success;
  const detail = useQuery({
    queryKey: enquiryKeys.detail(enquiryId),
    queryFn: ({ signal }) => enquiriesApi.get(enquiryId, signal),
    enabled: validId,
  });

  if (!validId) return <NotFoundState />;
  if (detail.isPending) return <LoadingState label="Loading enquiry" />;
  if (detail.isError) {
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }
  return <EnquiryView enquiry={detail.data} />;
}

function EnquiryView({ enquiry }: { enquiry: EnquiryDetail }) {
  const user = useAuthenticatedUser();
  const [reassigning, setReassigning] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const canCrm = hasPermission(user, permissionKey("crm", "view"));
  const canViewHistory = hasPermission(user, permissionKey("enquiries", "view"));
  const canEdit = enquiry.allowedActions.includes("edit") && !enquiry.archived;
  const canReassign = enquiry.allowedActions.includes("transfer_owner");

  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="enquiry-heading">
      <Link to="/sales/enquiries" className="text-sm text-accent hover:underline">
        ← Back to enquiries
      </Link>
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="enquiry-heading" className="text-2xl font-semibold text-foreground">
            Enquiry for {enquiry.customer.displayName}
          </h1>
          <EnquiryBadges enquiry={enquiry} />
        </div>
        <p className="text-sm text-muted-foreground">
          {destinationsText(enquiry.destinations)} · Owner: {enquiry.owner.name}
        </p>
      </header>

      <div className="flex flex-wrap gap-2">
        {canEdit ? (
          <Button asChild variant="outline">
            <Link to={`/sales/enquiries/${enquiry.id}/edit`}>Edit</Link>
          </Button>
        ) : null}
        {canReassign ? (
          <Button variant="outline" onClick={() => setReassigning(true)}>
            Reassign
          </Button>
        ) : null}
        <LifecycleControl enquiry={enquiry} />
      </div>
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <StatusControl enquiry={enquiry} />
        <div className="space-y-3">
          <PriorityControl enquiry={enquiry} />
        </div>
      </div>

      <EnquiryOverview enquiry={enquiry} />

      <EnquiryItinerariesSection enquiry={enquiry} />

      <EnquiryQuotationsSection enquiry={enquiry} />

      {canCrm ? <NotesSection source={enquiryNotesSource(enquiry.id)} /> : null}

      <TaskPanel link={{ enquiryId: enquiry.id }} sectionId="enquiry-tasks" />

      {canViewHistory ? (
        <AssignmentHistorySection
          headingId="enquiry-history-heading"
          queryKey={enquiryKeys.history(enquiry.id)}
          load={(signal) => enquiriesApi.assignmentHistory(enquiry.id, signal)}
        />
      ) : null}

      <TimelineList
        headingId="enquiry-activity-heading"
        heading="Activity"
        queryKey={enquiryKeys.timeline(enquiry.id, enquiry.version)}
        load={(cursor, signal) => enquiriesApi.timeline(enquiry.id, cursor, signal)}
      />

      {reassigning ? (
        <ReassignEnquiryDialog
          enquiry={enquiry}
          open
          onClose={() => setReassigning(false)}
          onDone={(message) => {
            setReassigning(false);
            setNotice(message);
          }}
        />
      ) : null}
    </section>
  );
}
