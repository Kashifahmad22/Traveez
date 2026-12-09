import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  archiveSupplierRequestSchema,
  supplierGstVerificationRequestSchema,
  type SupplierDetail,
  type SupplierFamily,
} from "@ghar/contracts";
import { useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { ReasonDialog } from "@/features/admin/reason-dialog";
import { suppliersApi } from "../api/suppliers-api";
import { FAMILY_CONFIG } from "../family";
import { supplierKeys } from "../query-keys";
import { supplierBusinessCode, supplierMutationMessage } from "../messages";

type Dialog = "archive" | "restore" | "verify" | "withdraw";

/**
 * Buttons come only from the server's allowedActions. Verification also needs a registered GST status and
 * an unverified (or verified, to withdraw) record. A 422 refreshes the record so the buttons match the server.
 */
export function SupplierActions({
  family,
  supplier,
  onNotice,
}: {
  family: SupplierFamily;
  supplier: SupplierDetail;
  onNotice: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<Dialog | undefined>();
  const { navPath } = FAMILY_CONFIG[family];
  const allowed = supplier.allowedActions;
  const verifyAllowed = allowed.includes("verify_gst");
  const showVerify =
    verifyAllowed &&
    supplier.gstStatus === "REGISTERED" &&
    supplier.gstVerification === "UNVERIFIED";
  const showWithdraw = verifyAllowed && supplier.gstVerification === "VERIFIED";

  function refreshAfterRuleError(error: unknown) {
    if (supplierBusinessCode(error)) {
      void queryClient.invalidateQueries({ queryKey: supplierKeys.detail(family, supplier.id) });
    }
  }

  function settle(updated: SupplierDetail, message: string) {
    queryClient.setQueryData(supplierKeys.detail(family, supplier.id), updated);
    void queryClient.invalidateQueries({ queryKey: supplierKeys.lists(family) });
    setDialog(undefined);
    onNotice(message);
  }

  const lifecycle = useMutation({
    mutationFn: ({ action, reason }: { action: "archive" | "restore"; reason: string }) =>
      action === "archive"
        ? suppliersApi[family].archive(supplier.id, reason)
        : suppliersApi[family].restore(supplier.id, reason),
    onSuccess: (updated, variables) =>
      settle(updated, variables.action === "archive" ? "Supplier archived." : "Supplier restored."),
    onError: refreshAfterRuleError,
  });

  const verification = useMutation({
    mutationFn: ({ verified, reason }: { verified: boolean; reason: string }) =>
      suppliersApi[family].verifyGst(supplier.id, {
        expectedVersion: supplier.version,
        verified,
        reason,
      }),
    onSuccess: (updated, variables) =>
      settle(
        updated,
        variables.verified ? "GST registration verified." : "GST verification withdrawn.",
      ),
    onError: refreshAfterRuleError,
  });

  const showEdit = allowed.includes("edit");
  const showArchive = allowed.includes("archive");
  const showRestore = allowed.includes("restore");
  if (!showEdit && !showArchive && !showRestore && !showVerify && !showWithdraw) return null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {showEdit ? (
          <Button asChild variant="outline">
            <Link to={`${navPath}/${supplier.id}/edit`}>Edit</Link>
          </Button>
        ) : null}
        {showVerify ? (
          <Button variant="outline" onClick={() => setDialog("verify")}>
            Verify GST
          </Button>
        ) : null}
        {showWithdraw ? (
          <Button variant="outline" onClick={() => setDialog("withdraw")}>
            Withdraw verification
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

      {dialog === "archive" || dialog === "restore" ? (
        <ReasonDialog
          open
          onClose={() => setDialog(undefined)}
          title={dialog === "archive" ? "Archive supplier" : "Restore supplier"}
          description={
            dialog === "archive"
              ? "Archived suppliers are hidden from the list unless you include them. Their GST data is kept."
              : "The supplier returns to the active list."
          }
          confirmLabel={dialog === "archive" ? "Archive supplier" : "Restore supplier"}
          reasonSchema={archiveSupplierRequestSchema.shape.reason}
          destructive={dialog === "archive"}
          errorMessage={supplierMutationMessage}
          onConfirm={async (reason) => {
            await lifecycle.mutateAsync({ action: dialog, reason });
          }}
        />
      ) : null}

      {dialog === "verify" || dialog === "withdraw" ? (
        <ReasonDialog
          open
          onClose={() => setDialog(undefined)}
          title={dialog === "verify" ? "Verify GST registration" : "Withdraw GST verification"}
          description={
            dialog === "verify"
              ? "Confirm the GSTIN and registered state against the registration certificate. Only a verified registration is used for GST pricing."
              : "The registration returns to Unverified, and pricing will not use its state until it is verified again."
          }
          confirmLabel={dialog === "verify" ? "Mark as verified" : "Withdraw verification"}
          reasonSchema={supplierGstVerificationRequestSchema.shape.reason}
          destructive={dialog === "withdraw"}
          errorMessage={supplierMutationMessage}
          onConfirm={async (reason) => {
            await verification.mutateAsync({ verified: dialog === "verify", reason });
          }}
        />
      ) : null}
    </div>
  );
}
