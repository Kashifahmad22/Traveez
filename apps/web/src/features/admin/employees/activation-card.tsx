import { useQuery } from "@tanstack/react-query";
import { type EmployeeDetail, hasPermission, permissionKey } from "@ghar/contracts";
import { useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { formatDateTime } from "@/lib/format-date";
import { adminApi } from "../api/admin-api";
import { mutationErrorMessage } from "../api-messages";
import { OneTimeLink } from "../one-time-link";
import { adminKeys } from "../query-keys";
import { StatusBadge } from "./employee-badges";
import { formatLastLogin } from "./format-last-login";

interface IssuedLink {
  url: string;
  expiresAt: string;
}

export function ActivationCard({ employee }: { employee: EmployeeDetail }) {
  const user = useAuthenticatedUser();
  const canIssue = hasPermission(user, permissionKey("employees", "create"));
  const activation = useQuery({
    queryKey: adminKeys.activation(employee.id),
    queryFn: ({ signal }) => adminApi.getActivation(employee.id, signal),
  });
  const [link, setLink] = useState<IssuedLink | undefined>();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [pending, setPending] = useState(false);

  if (activation.isPending) return <LoadingState label="Loading account status" />;
  if (activation.isError) {
    return <ApiErrorView error={activation.error} onRetry={() => void activation.refetch()} />;
  }
  const status = activation.data;
  const latest = status.latestInvitation;

  async function reissue() {
    setError(undefined);
    setPending(true);
    try {
      const response = await adminApi.reissueInvitation(employee.id);
      setLink({ url: response.activationUrl, expiresAt: response.activationExpiresAt });
      setConfirming(false);
      void activation.refetch();
    } catch (failure) {
      setError(mutationErrorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="activation-heading" className="space-y-4">
      <h2 id="activation-heading" className="text-lg font-semibold text-foreground">
        Account
      </h2>
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        <div>
          <dt className="text-sm text-muted-foreground">Status</dt>
          <dd className="mt-1">
            <StatusBadge status={status.status} />
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Password</dt>
          <dd className="mt-1 text-sm">{status.hasPassword ? "Set" : "Not set"}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Two-step verification</dt>
          <dd className="mt-1 text-sm">{status.totpEnabled ? "Enabled" : "Not enabled"}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Last login</dt>
          <dd className="mt-1 text-sm">{formatLastLogin(status.lastLoginAt)}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-sm text-muted-foreground">Latest invitation</dt>
          <dd className="mt-1 text-sm">
            {latest
              ? `${latest.state.charAt(0)}${latest.state.slice(1).toLowerCase()} · expires ${formatDateTime(latest.expiresAt)}`
              : "None"}
          </dd>
        </div>
      </dl>

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {link ? (
        <OneTimeLink
          url={link.url}
          expiresAt={link.expiresAt}
          onDismiss={() => setLink(undefined)}
        />
      ) : null}
      {canIssue && status.status === "INVITED" ? (
        <div>
          <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
            Reissue invitation
          </Button>
        </div>
      ) : null}

      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Reissue invitation?"
        description={`Issue a new one-time activation link for ${employee.name}. The link is shown once, on this screen.`}
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button onClick={() => void reissue()} disabled={pending}>
            {pending ? "Working..." : "Reissue invitation"}
          </Button>
        </div>
      </Dialog>
    </section>
  );
}
