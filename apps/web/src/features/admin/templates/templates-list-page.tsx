import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { formatDate } from "@/lib/format-date";
import { adminApi } from "../api/admin-api";
import { adminKeys } from "../query-keys";

export function TemplatesListPage() {
  const user = useAuthenticatedUser();
  const templates = useQuery({
    queryKey: adminKeys.templates,
    queryFn: ({ signal }) => adminApi.listTemplates(signal),
  });

  let content;
  if (templates.isPending) {
    content = <LoadingState label="Loading templates" />;
  } else if (templates.isError) {
    content = <ApiErrorView error={templates.error} onRetry={() => void templates.refetch()} />;
  } else if (templates.data.length === 0) {
    content = (
      <p
        role="status"
        className="rounded-md border border-border bg-surface p-6 text-center text-sm text-muted-foreground"
      >
        No permission templates yet.
        {user.isOwner ? " Create one to speed up access for new employees." : ""}
      </p>
    );
  } else {
    content = (
      <div className="overflow-x-auto rounded-md border border-border bg-surface">
        <table className="w-full min-w-[640px] text-left text-sm">
          <caption className="sr-only">Permission templates</caption>
          <thead className="bg-muted text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Name
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Description
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Applied to
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Updated
              </th>
            </tr>
          </thead>
          <tbody>
            {templates.data.map((template) => (
              <tr key={template.id} className="border-t border-border">
                <td className="px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/team/templates/${template.id}`}
                      className="font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {template.name}
                    </Link>
                    {template.isSystem ? <Badge tone="info">System</Badge> : null}
                  </div>
                </td>
                <td className="px-3 py-2 text-muted-foreground">{template.description || "—"}</td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {template.appliedToEmployees === 1
                    ? "1 employee"
                    : `${template.appliedToEmployees} employees`}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{formatDate(template.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <section className="max-w-6xl space-y-6" aria-labelledby="templates-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 id="templates-heading" className="text-2xl font-semibold text-foreground">
            Permission templates
          </h1>
          <p className="text-sm text-muted-foreground">
            Templates are copied presets. Editing a template does not change anyone&apos;s access
            until you re-apply it.
          </p>
        </div>
        {user.isOwner ? (
          <Button asChild>
            <Link to="/team/templates/new">New template</Link>
          </Button>
        ) : null}
      </div>
      {content}
    </section>
  );
}
