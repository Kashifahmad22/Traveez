import { useMutation, useQueryClient } from "@tanstack/react-query";
import { archiveCustomerRequestSchema, type CustomerDetail } from "@ghar/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ReasonDialog } from "@/features/admin/reason-dialog";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { customersApi } from "../api/customers-api";
import { businessRuleCode, customerMutationMessage } from "../messages";
import { customerKeys } from "../query-keys";
import { canOfferTransfer, TransferOwnerDialog } from "./transfer-owner-dialog";

type LifecycleAction = "archive" | "restore";

/**
 * Buttons come only from the server's allowedActions (plus the employees.view check the transfer needs).
 * A 422 state conflict (already archived, and so on) refreshes the record so the buttons match the server.
 */
export function CustomerActions({
  customer,
  onEdit,
}: {
  customer: CustomerDetail;
  onEdit: () => void;
}) {
  const user = useAuthenticatedUser();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<LifecycleAction | "transfer" | undefined>();
  const [message, setMessage] = useState<string | undefined>();
  const allowed = customer.allowedActions;
  const transferAllowed = canOfferTransfer(customer, user);

  const lifecycle = useMutation({
    mutationFn: ({ action, reason }: { action: LifecycleAction; reason: string }) =>
      action === "archive"
        ? customersApi.archive(customer.id, reason)
        : customersApi.restore(customer.id, reason),
    onSuccess: (updated, variables) => {
      queryClient.setQueryData(customerKeys.detail(customer.id), updated);
      void queryClient.invalidateQueries({ queryKey: customerKeys.lists });
      setMessage(variables.action === "archive" ? "Customer archived." : "Customer restored.");
      setDialog(undefined);
    },
    onError: (error) => {
      if (businessRuleCode(error))
        void queryClient.invalidateQueries({ queryKey: customerKeys.detail(customer.id) });
    },
  });

  const archiveReason = archiveCustomerRequestSchema.shape.reason;
  const showArchive = allowed.includes("archive");
  const showRestore = allowed.includes("restore");
  if (!allowed.includes("edit") && !showArchive && !showRestore && !transferAllowed) {
    return <p className="text-sm text-muted-foreground">{message ?? ""}</p>;
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {allowed.includes("edit") ? (
          <Button variant="outline" onClick={onEdit}>
            Edit
          </Button>
        ) : null}
        {transferAllowed ? (
          <Button variant="outline" onClick={() => setDialog("transfer")}>
            Transfer owner
          </Button>
        ) : null}
        {showArchive ? (
          <Button variant="outline" onClick={() => setDialog("archive")}>
            Archive
          </Button>
        ) : null}
        {showRestore ? (
          <Button variant="outline" onClick={() => setDialog("restore")}>
            Restore
          </Button>
        ) : null}
      </div>
      {message ? (
        <p role="status" className="text-sm text-success">
          {message}
        </p>
      ) : null}

      {dialog === "archive" || dialog === "restore" ? (
        <ReasonDialog
          open
          onClose={() => setDialog(undefined)}
          title={dialog === "archive" ? "Archive customer" : "Restore customer"}
          description={
            dialog === "archive"
              ? "Archived customers keep their phone numbers reserved and are hidden from lists unless you include them."
              : "The customer returns to the active lists."
          }
          confirmLabel={dialog === "archive" ? "Archive customer" : "Restore customer"}
          reasonSchema={archiveReason}
          destructive={dialog === "archive"}
          errorMessage={customerMutationMessage}
          onConfirm={async (reason) => {
            setMessage(undefined);
            await lifecycle.mutateAsync({ action: dialog, reason });
          }}
        />
      ) : null}
      {dialog === "transfer" ? (
        <TransferOwnerDialog
          customer={customer}
          open
          onClose={() => setDialog(undefined)}
          onTransferred={() => {
            setDialog(undefined);
            setMessage("Ownership transferred.");
          }}
        />
      ) : null}
    </div>
  );
}
