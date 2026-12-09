import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { hasPermission, permissionKey, type QuotationDetail } from "@ghar/contracts";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { formatCalendarDate } from "@/lib/format-date";
import { PdfControls } from "./pdf-controls";
import { WhatsappShareDialog } from "./whatsapp-share-dialog";

export const NOTHING_APPROVED_MESSAGE =
  "Nothing approved yet — PDFs and sharing are available once a version is approved.";

/**
 * Sharing for the latest APPROVED version (D-077). Sharing is disabled for an expired version, when the API
 * says canShare is false, or before the PDF exists. The API checks every one of these again.
 */
export function SharePanel({ quotation }: { quotation: QuotationDetail }) {
  const user = useAuthenticatedUser();
  const [sharing, setSharing] = useState(false);
  const sharingState = quotation.sharing;

  if (!sharingState) {
    return (
      <section aria-labelledby="share-heading" className="space-y-2">
        <h2 id="share-heading" className="text-lg font-semibold text-foreground">
          Share
        </h2>
        <p className="text-sm text-muted-foreground">{NOTHING_APPROVED_MESSAGE}</p>
      </section>
    );
  }

  const blockedReason = sharingState.expired
    ? "This version has passed its validity date. Revise the quotation to share it again."
    : !sharingState.canShare
      ? "Sharing is not available for your account."
      : sharingState.pdf === null
        ? "Generate the PDF before sharing."
        : undefined;
  const canViewCustomer = hasPermission(user, permissionKey("customers", "view"));

  return (
    <section aria-labelledby="share-heading" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="share-heading" className="text-lg font-semibold text-foreground">
          Share
        </h2>
        {sharingState.expired ? <Badge tone="danger">Expired</Badge> : null}
      </div>
      <div className="space-y-1 text-sm text-foreground">
        <p>Version {sharingState.versionNo} (latest approved)</p>
        <p>
          {sharingState.validUntil
            ? `Valid until ${formatCalendarDate(sharingState.validUntil)}`
            : "No validity date"}
        </p>
      </div>
      <PdfControls
        key={`${sharingState.versionNo}-${sharingState.pdf?.sha256 ?? "none"}`}
        quotationId={quotation.id}
        quotationNumber={quotation.number}
        versionNo={sharingState.versionNo}
        pdf={sharingState.pdf}
      />
      <div className="space-y-2">
        <Button
          type="button"
          onClick={() => setSharing(true)}
          disabled={blockedReason !== undefined}
          aria-describedby={blockedReason ? "share-blocked-reason" : undefined}
        >
          Share on WhatsApp
        </Button>
        {blockedReason ? (
          <p id="share-blocked-reason" className="text-sm text-muted-foreground">
            {blockedReason}
          </p>
        ) : null}
      </div>
      {sharing ? (
        <WhatsappShareDialog
          quotation={quotation}
          versionNo={sharingState.versionNo}
          quotationNumber={quotation.number}
          canViewCustomer={canViewCustomer}
          onClose={() => setSharing(false)}
        />
      ) : null}
    </section>
  );
}
