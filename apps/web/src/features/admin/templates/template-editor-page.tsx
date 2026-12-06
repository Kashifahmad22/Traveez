import { useQuery } from "@tanstack/react-query";
import { idSchema } from "@ghar/contracts";
import { Link, useParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { ForbiddenState } from "@/components/states/forbidden-state";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { adminApi } from "../api/admin-api";
import { adminKeys } from "../query-keys";
import { TemplateEditor } from "./template-editor";

/** Owner-only: create (no templateId) or edit (templateId). Non-owners see the 403 state (D-046). */
export function TemplateEditorPage() {
  const user = useAuthenticatedUser();
  const { templateId } = useParams();
  const editing = templateId !== undefined;
  const validId = editing && idSchema.safeParse(templateId).success;
  const existing = useQuery({
    queryKey: adminKeys.template(templateId ?? ""),
    queryFn: ({ signal }) => adminApi.getTemplate(templateId ?? "", signal),
    enabled: user.isOwner && validId,
  });

  if (!user.isOwner) return <ForbiddenState />;
  if (editing && !validId) return <NotFoundState />;

  let body;
  if (!editing) {
    body = <TemplateEditor />;
  } else if (existing.isPending) {
    body = <LoadingState label="Loading template" />;
  } else if (existing.isError) {
    body = <ApiErrorView error={existing.error} onRetry={() => void existing.refetch()} />;
  } else {
    body = <TemplateEditor key={existing.data.updatedAt} initial={existing.data} />;
  }

  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="template-editor-heading">
      <Link
        to={editing && templateId ? `/team/templates/${templateId}` : "/team/templates"}
        className="text-sm text-accent hover:underline"
      >
        ← Back
      </Link>
      <h1 id="template-editor-heading" className="text-2xl font-semibold text-foreground">
        {editing ? "Edit template" : "New template"}
      </h1>
      {body}
    </section>
  );
}
