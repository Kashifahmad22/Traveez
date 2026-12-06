import { useQueryClient } from "@tanstack/react-query";
import {
  deactivateEmployeeRequestSchema,
  type EmployeeDetail,
  hasPermission,
  permissionKey,
  reactivateEmployeeRequestSchema,
} from "@ghar/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { adminApi } from "../api/admin-api";
import { OneTimeLink } from "../one-time-link";
import { ReasonDialog } from "../reason-dialog";
import { adminKeys } from "../query-keys";

interface IssuedLink {
  url: string;
  expiresAt: string;
}

/**
 * Deactivate and reactivate. The owner and the signed-in user are never offered deactivation; the
 * API refuses both anyway. Reactivation may return a fresh one-time link, shown here once.
 */
export function LifecycleCard({ employee }: { employee: EmployeeDetail }) {
  const user = useAuthenticatedUser();
  const queryClient = useQueryClient();
  const canEdit = hasPermission(user, permissionKey("employees", "edit"));
  const isSelf = employee.id === user.employeeId;
  const [dialog, setDialog] = useState<"deactivate" | "reactivate" | undefined>();
  const [message, setMessage] = useState<string | undefined>();
  const [link, setLink] = useState<IssuedLink | undefined>();

  const canDeactivate =
    canEdit && !employee.isOwner && !isSelf && employee.status !== "DEACTIVATED";
  const canReactivate = canEdit && employee.status === "DEACTIVATED";
  if (!canDeactivate && !canReactivate) return null;

  function refreshEmployee() {
    void queryClient.invalidateQueries({ queryKey: adminKeys.employee(employee.id) });
    void queryClient.invalidateQueries({ queryKey: adminKeys.activation(employee.id) });
    void queryClient.invalidateQueries({ queryKey: ["admin", "employees"] });
    void queryClient.invalidateQueries({ queryKey: adminKeys.accessReviews });
  }

  return (
    <section aria-labelledby="lifecycle-heading" className="space-y-4 border-t border-border pt-6">
      <h2 id="lifecycle-heading" className="text-lg font-semibold text-foreground">
        Employment status
      </h2>
      {message ? (
        <p role="status" className="text-sm text-success">
          {message}
        </p>
      ) : null}
      {link ? (
        <OneTimeLink
          url={link.url}
          expiresAt={link.expiresAt}
          onDismiss={() => setLink(undefined)}
        />
      ) : null}
      {canDeactivate ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Deactivating ends all of this employee&apos;s sessions immediately. They cannot sign in
            until they are reactivated.
          </p>
          <Button
            variant="outline"
            className="border-danger text-danger"
            onClick={() => setDialog("deactivate")}
          >
            Deactivate employee
          </Button>
        </div>
      ) : null}
      {canReactivate ? (
        <Button variant="outline" onClick={() => setDialog("reactivate")}>
          Reactivate employee
        </Button>
      ) : null}

      <ReasonDialog
        open={dialog === "deactivate"}
        onClose={() => setDialog(undefined)}
        title="Deactivate employee"
        description={`${employee.name} will be signed out everywhere and cannot sign in until reactivated.`}
        confirmLabel="Deactivate employee"
        destructive
        reasonSchema={deactivateEmployeeRequestSchema.shape.reason}
        onConfirm={async (reason) => {
          await adminApi.deactivate(employee.id, { reason });
          setDialog(undefined);
          setLink(undefined);
          setMessage("Employee deactivated. Their sessions have ended.");
          refreshEmployee();
        }}
      />
      <ReasonDialog
        open={dialog === "reactivate"}
        onClose={() => setDialog(undefined)}
        title="Reactivate employee"
        description={`${employee.name} can sign in again. If they have never set a password, a new activation link is issued.`}
        confirmLabel="Reactivate employee"
        reasonSchema={reactivateEmployeeRequestSchema.shape.reason}
        onConfirm={async (reason) => {
          const response = await adminApi.reactivate(employee.id, { reason });
          setDialog(undefined);
          if (response.activationUrl && response.activationExpiresAt) {
            setLink({ url: response.activationUrl, expiresAt: response.activationExpiresAt });
            setMessage("Employee reactivated. Share the activation link below.");
          } else {
            setLink(undefined);
            setMessage("Employee reactivated.");
          }
          refreshEmployee();
        }}
      />
    </section>
  );
}
