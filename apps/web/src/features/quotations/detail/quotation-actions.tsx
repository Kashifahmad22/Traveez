import {
  hasPermission,
  permissionKey,
  type QuotationDetail,
  type QuotationVersion,
} from "@ghar/contracts";
import { useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { ReasonDialog } from "@/features/admin/reason-dialog";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { quotationsApi } from "../api/quotations-api";
import { ContentForm } from "../content/content-form";
import { PricingForm } from "../pricing/pricing-form";
import { QUOTATION_STATE_LABELS } from "../labels";
import { quotationMutationMessage, quotationRuleCode, SELF_APPROVAL_NOTE } from "../messages";
import { MutationAlert } from "./mutation-alert";
import { useQuotationWrite, useReloadQuotation } from "./use-quotation-write";

type Panel = "content" | "pricing" | null;

const COMMENT_MIN = 5;
const commentSchema = z
  .string()
  .trim()
  .min(COMMENT_MIN, `Enter at least ${COMMENT_MIN} characters.`)
  .max(1000, "Use at most 1,000 characters.");

/** Approval comment: optional (contract); when given, the same length rules as a rejection reason. */
const optionalCommentSchema = z
  .string()
  .trim()
  .max(1000, "Use at most 1,000 characters.")
  .refine((v) => v === "" || v.length >= COMMENT_MIN, `Enter at least ${COMMENT_MIN} characters.`);

/**
 * Actions on the newest version. Each button appears only when the API lists its action in allowedActions
 * (cosmetic; the API checks every request). Price needs the COSTING audience. The forms and the reason
 * dialogs stay open on failure so nothing the user typed is lost.
 */
export function QuotationActions({
  quotation,
  version,
}: {
  quotation: QuotationDetail;
  version: QuotationVersion;
}) {
  const [panel, setPanel] = useState<Panel>(null);
  const [dialog, setDialog] = useState<"approve" | "reject" | null>(null);
  const [notice, setNotice] = useState<string | undefined>();
  const user = useAuthenticatedUser();
  const allowed = (action: QuotationDetail["allowedActions"][number]) =>
    quotation.allowedActions.includes(action);
  const id = quotation.id;
  const reloadQuotation = useReloadQuotation(id);
  // The detail does not say who finalised a version, so the note shows for any approver whose
  // pending version has no approve action (cosmetic; the API enforces self_approval_forbidden).
  const showSelfApprovalNote =
    hasPermission(user, permissionKey("quotations", "approve")) &&
    version.state === "PENDING_APPROVAL" &&
    !allowed("approve");

  const finalize = useQuotationWrite(
    id,
    () => quotationsApi.finalize(id, quotation.version),
    (next) => {
      setPanel(null);
      setNotice(
        next.current.state === "APPROVED"
          ? "Finalised and approved. The PDF and sharing are now available."
          : `Finalised. The version is ${QUOTATION_STATE_LABELS[next.current.state].toLowerCase()}.`,
      );
    },
  );
  const approve = useQuotationWrite(
    id,
    (comment: string) =>
      quotationsApi.approve(id, quotation.version, comment === "" ? undefined : comment),
    () => {
      setDialog(null);
      setNotice("Approved. The version can now be shared.");
    },
  );
  const reject = useQuotationWrite(
    id,
    (comment: string) => quotationsApi.reject(id, quotation.version, comment),
    () => {
      setDialog(null);
      setNotice("Rejected. The salesperson can revise the quotation.");
    },
  );
  const revise = useQuotationWrite(
    id,
    () => quotationsApi.revise(id, quotation.version),
    (next) => {
      setPanel(null);
      setNotice(`A new draft (version ${next.current.versionNo}) is ready to edit.`);
    },
  );

  const canPrice = allowed("price") && version.audience === "COSTING";
  const hasButtons =
    allowed("edit_content") ||
    canPrice ||
    allowed("finalize") ||
    allowed("approve") ||
    allowed("reject") ||
    allowed("revise");

  return (
    <section aria-labelledby="quotation-actions-heading" className="space-y-4">
      <h2 id="quotation-actions-heading" className="text-lg font-semibold text-foreground">
        Actions
      </h2>
      {hasButtons ? (
        <div className="flex flex-wrap gap-2">
          {allowed("edit_content") ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setPanel("content")}
              disabled={panel !== null && panel !== "content"}
            >
              Edit content
            </Button>
          ) : null}
          {canPrice ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setPanel("pricing")}
              disabled={panel !== null && panel !== "pricing"}
            >
              Price
            </Button>
          ) : null}
          {allowed("finalize") ? (
            <Button
              type="button"
              onClick={() => finalize.mutate(undefined)}
              disabled={finalize.isPending}
            >
              {finalize.isPending ? "Finalising..." : "Finalise"}
            </Button>
          ) : null}
          {allowed("approve") ? (
            <Button type="button" onClick={() => setDialog("approve")}>
              Approve
            </Button>
          ) : null}
          {allowed("reject") ? (
            <Button type="button" variant="outline" onClick={() => setDialog("reject")}>
              Reject
            </Button>
          ) : null}
          {allowed("revise") ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => revise.mutate(undefined)}
              disabled={revise.isPending}
            >
              {revise.isPending ? "Revising..." : "Revise"}
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          No actions are available on this version for your account.
        </p>
      )}
      {showSelfApprovalNote ? (
        <p role="note" className="text-sm text-muted-foreground">
          {SELF_APPROVAL_NOTE}
        </p>
      ) : null}
      {allowed("finalize") ? (
        <p className="text-xs text-muted-foreground">
          Finalising locks this version. Later changes need a revision.
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}
      {panel === "content" ? (
        <ContentForm
          quotation={quotation}
          version={version}
          onDone={() => {
            setPanel(null);
            setNotice("Content saved.");
          }}
          onCancel={() => setPanel(null)}
        />
      ) : null}
      {panel === "pricing" && version.audience === "COSTING" ? (
        <PricingForm
          quotation={quotation}
          version={version}
          onDone={() => {
            setPanel(null);
            setNotice("Pricing saved.");
          }}
          onCancel={() => setPanel(null)}
        />
      ) : null}
      {finalize.isError ? <MutationAlert error={finalize.error} quotationId={id} /> : null}
      {revise.isError ? <MutationAlert error={revise.error} quotationId={id} /> : null}
      {dialog === null && (approve.isError || reject.isError) ? (
        <MutationAlert error={approve.error ?? reject.error} quotationId={id} />
      ) : null}
      {dialog === "approve" ? (
        <ReasonDialog
          open
          onClose={() => setDialog(null)}
          title="Approve quotation"
          description="Approving lets this version be shared. A comment for the record is optional."
          confirmLabel="Approve"
          reasonSchema={optionalCommentSchema}
          errorMessage={quotationMutationMessage}
          onConfirm={async (comment) => {
            try {
              await approve.mutateAsync(comment);
            } catch (error) {
              // A stale page may still offer approve: refresh so the actions match the server.
              if (quotationRuleCode(error) === "self_approval_forbidden") reloadQuotation();
              throw error;
            }
          }}
        />
      ) : null}
      {dialog === "reject" ? (
        <ReasonDialog
          open
          onClose={() => setDialog(null)}
          title="Reject quotation"
          description="Say why, so the salesperson knows what to change."
          confirmLabel="Reject"
          destructive
          reasonSchema={commentSchema}
          errorMessage={quotationMutationMessage}
          onConfirm={async (comment) => {
            await reject.mutateAsync(comment);
          }}
        />
      ) : null}
    </section>
  );
}
