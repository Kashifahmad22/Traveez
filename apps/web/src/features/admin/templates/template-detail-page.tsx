import { useQuery } from "@tanstack/react-query";
import { hasPermission, idSchema, permissionKey } from "@ghar/contracts";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { AccessGrid } from "../access/access-grid";
import { bpsToPercentText } from "../access/access-model";
import { stateFromSnapshot } from "../access/editor-state";
import { SensitivePanel } from "../access/sensitive-panel";
import { adminApi } from "../api/admin-api";
import { adminKeys } from "../query-keys";
import { formatDate } from "@/lib/format-date";
import { ReapplyDialog } from "./reapply-dialog";
import { ReapplyResults, type ReapplyOutcome } from "./reapply-results";

const noop = () => undefined;

export function TemplateDetailPage() {
  const user = useAuthenticatedUser();
  const { templateId = "" } = useParams();
  const validId = idSchema.safeParse(templateId).success;
  const template = useQuery({
    queryKey: adminKeys.template(templateId),
    queryFn: ({ signal }) => adminApi.getTemplate(templateId, signal),
    enabled: validId,
  });
  const [reapplyOpen, setReapplyOpen] = useState(false);
  const [outcome, setOutcome] = useState<ReapplyOutcome | undefined>();
  const canReapply = hasPermission(user, permissionKey("employees", "edit"));

  if (!validId) return <NotFoundState />;
  if (template.isPending) return <LoadingState label="Loading template" />;
  if (template.isError) {
    return <ApiErrorView error={template.error} onRetry={() => void template.refetch()} />;
  }
  const data = template.data;
  // Read-only: the same grid and sensitive panel as the Access tab, with editing switched off.
  const readState = stateFromSnapshot(data);

  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="template-heading">
      <Link to="/team/templates" className="text-sm text-accent hover:underline">
        ← Back to permission templates
      </Link>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 id="template-heading" className="text-2xl font-semibold text-foreground">
            {data.name}
          </h1>
          {data.isSystem ? <Badge tone="info">System</Badge> : null}
        </div>
        {data.description ? (
          <p className="text-sm text-muted-foreground">{data.description}</p>
        ) : null}
        <p className="text-sm text-muted-foreground">
          Applied to{" "}
          {data.appliedToEmployees === 1 ? "1 employee" : `${data.appliedToEmployees} employees`} ·
          Updated {formatDate(data.updatedAt)} · Maximum discount{" "}
          {bpsToPercentText(data.maxDiscountBps)}%
        </p>
        <p className="text-sm text-foreground">
          Templates are copied presets. Editing this template does not change anyone&apos;s access
          until you re-apply it.
        </p>
      </header>

      <div className="flex flex-wrap gap-2">
        {user.isOwner ? (
          <Button variant="outline" asChild>
            <Link to={`/team/templates/${data.id}/edit`}>Edit template</Link>
          </Button>
        ) : null}
        {canReapply ? (
          <Button onClick={() => setReapplyOpen(true)}>Re-apply to employees</Button>
        ) : null}
      </div>

      {outcome ? <ReapplyResults outcome={outcome} /> : null}

      <section aria-labelledby="template-access-heading" className="space-y-3">
        <h2 id="template-access-heading" className="text-lg font-semibold text-foreground">
          Module access
        </h2>
        <AccessGrid state={readState} editable={false} onScopeChange={noop} />
      </section>
      <SensitivePanel state={readState} editable={false} onChange={noop} />

      {reapplyOpen ? (
        <ReapplyDialog
          templateId={data.id}
          templateName={data.name}
          onClose={() => setReapplyOpen(false)}
          onDone={(next) => {
            setReapplyOpen(false);
            setOutcome(next);
          }}
        />
      ) : null}
    </section>
  );
}
