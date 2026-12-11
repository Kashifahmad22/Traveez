import { type EmployeeDetail, hasPermission, permissionKey } from "@ghar/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { CrmHandoverDialog } from "./crm-handover-dialog";

/**
 * Entry point of the handover wizard on the employee profile (CRM-6). Shown with employees.edit and at any
 * employment status: the handover is not tied to deactivation. Cosmetic gate only; the API enforces it.
 */
export function CrmHandoverCard({ employee }: { employee: EmployeeDetail }) {
  const user = useAuthenticatedUser();
  const canEdit = hasPermission(user, permissionKey("employees", "edit"));
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | undefined>();

  if (!canEdit) return null;

  return (
    <section
      aria-labelledby="crm-handover-heading"
      className="space-y-4 border-t border-border pt-6"
    >
      <h2 id="crm-handover-heading" className="text-lg font-semibold text-foreground">
        CRM work
      </h2>
      <p className="text-sm text-muted-foreground">
        Move this employee&apos;s customers, enquiries and open follow-ups to colleagues in one
        step. Each move is recorded on the record&apos;s history.
      </p>
      {message ? (
        <p role="status" className="text-sm text-success">
          {message}
        </p>
      ) : null}
      <Button variant="outline" onClick={() => setOpen(true)}>
        Hand over CRM work
      </Button>
      {open ? (
        <CrmHandoverDialog
          employee={employee}
          onClose={() => setOpen(false)}
          onDone={(summary) => {
            setOpen(false);
            setMessage(summary);
          }}
        />
      ) : null}
    </section>
  );
}
