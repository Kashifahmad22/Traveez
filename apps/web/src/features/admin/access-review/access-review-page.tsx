import { useQuery } from "@tanstack/react-query";
import { idSchema } from "@ghar/contracts";
import { Link, useParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { formatDateTime } from "@/lib/format-date";
import { adminApi } from "../api/admin-api";
import { AuditEventList } from "../audit/audit-event-list";
import { EmployeeHeader } from "../employees/employee-header";
import { adminKeys } from "../query-keys";
import { OwnerGate } from "../shared/owner-gate";
import { EffectiveAccess } from "./effective-access";
import { MarkReviewedForm } from "./mark-reviewed-form";
import type { AccessReview } from "./review-types";
import { ReviewAssignments } from "./review-assignments";

/** Owner-only access review for one employee (D-046). */
export function AccessReviewPage() {
  return (
    <OwnerGate>
      <AccessReviewDetail />
    </OwnerGate>
  );
}

function AccessReviewDetail() {
  const { employeeId = "" } = useParams();
  const validId = idSchema.safeParse(employeeId).success;
  const review = useQuery({
    queryKey: adminKeys.accessReview(employeeId),
    queryFn: ({ signal }) => adminApi.getAccessReview(employeeId, signal),
    enabled: validId,
  });

  if (!validId) return <NotFoundState />;
  if (review.isPending) return <LoadingState label="Loading access review" />;
  if (review.isError) {
    return <ApiErrorView error={review.error} onRetry={() => void review.refetch()} />;
  }

  const data: AccessReview = review.data;
  return (
    <section className="max-w-5xl space-y-8" aria-label="Access review">
      <Link to="/team/access-review" className="text-sm text-accent hover:underline">
        ← Back to access review
      </Link>
      <div className="space-y-2">
        <EmployeeHeader employee={data.employee} />
        <Link
          to={`/team/employees/${data.employee.id}`}
          className="text-sm text-accent hover:underline"
        >
          Open employee record
        </Link>
      </div>

      <EffectiveAccess effective={data.effective} />
      <ReviewAssignments assignments={data.assignments} />

      <section aria-labelledby="last-review-heading" className="space-y-4">
        <h2 id="last-review-heading" className="text-lg font-semibold text-foreground">
          Last review
        </h2>
        {data.lastReview ? (
          <div className="space-y-1 text-sm">
            <p>Reviewed {formatDateTime(data.lastReview.at)}</p>
            {data.lastReview.notes ? (
              <p className="whitespace-pre-wrap text-muted-foreground">{data.lastReview.notes}</p>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Never reviewed</p>
        )}
        <div className="max-w-xl space-y-3">
          <h3 className="text-base font-semibold text-foreground">Mark as reviewed</h3>
          <MarkReviewedForm employeeId={data.employee.id} />
        </div>
      </section>

      <section aria-labelledby="permission-history-heading" className="space-y-3">
        <h2 id="permission-history-heading" className="text-lg font-semibold text-foreground">
          Permission history
        </h2>
        {data.permissionHistory.length === 0 ? (
          <p role="status" className="text-sm text-muted-foreground">
            No permission changes recorded.
          </p>
        ) : (
          <AuditEventList events={newestFirst(data.permissionHistory)} />
        )}
      </section>
    </section>
  );
}

function newestFirst<T extends { at: string }>(events: readonly T[]): T[] {
  return [...events].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
