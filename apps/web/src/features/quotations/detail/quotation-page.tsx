import { useQuery } from "@tanstack/react-query";
import {
  hasPermission,
  idSchema,
  optionLetter,
  permissionKey,
  type QuotationDetail,
  type QuotationVersion,
} from "@ghar/contracts";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { enquiryPath, itineraryEditorPath } from "@/features/itineraries/paths";
import { optionHeading } from "@/features/itineraries/labels";
import { formatDateTime } from "@/lib/format-date";
import { isApiError } from "@/lib/api/errors";
import { quotationsApi } from "../api/quotations-api";
import { QUOTATION_STATE_LABELS } from "../labels";
import { quotationLoadMessage } from "../messages";
import { quotationKeys } from "../query-keys";
import { formatPaiseInr } from "../money";
import { PdfControls } from "../share/pdf-controls";
import { ShareHistory } from "../share/share-history";
import { SharePanel } from "../share/share-panel";
import { ConversionPanel } from "@/features/bookings/conversion/conversion-panel";
import { QuotationActions } from "./quotation-actions";
import { StateBadge, VersionView } from "./version-view";
import { VersionHistory } from "./version-history";

/**
 * One quotation: header, version history, the selected version (read-only unless it is the newest), actions
 * on the newest version, PDF and sharing. A missing, foreign or out-of-scope id shows the same not-found state.
 */
export function QuotationPage() {
  const { quotationId = "" } = useParams();
  const validId = idSchema.safeParse(quotationId).success;
  const detail = useQuery({
    queryKey: quotationKeys.detail(quotationId),
    queryFn: ({ signal }) => quotationsApi.get(quotationId, signal),
    enabled: validId,
  });

  if (!validId) return <QuotationNotFound />;
  if (detail.isPending) return <LoadingState label="Loading quotation" />;
  if (detail.isError) {
    if (isApiError(detail.error) && detail.error.status === 404) return <QuotationNotFound />;
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }
  return <QuotationView quotation={detail.data} />;
}

function QuotationNotFound() {
  return (
    <div role="alert" className="mx-auto max-w-md p-6 text-center">
      <h1 className="text-lg font-semibold">Quotation not found or not available to you</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        <Link to="/trips/quotations" className="text-accent hover:underline">
          Back to quotations
        </Link>
      </p>
    </div>
  );
}

function QuotationView({ quotation }: { quotation: QuotationDetail }) {
  const user = useAuthenticatedUser();
  const [selectedNo, setSelectedNo] = useState<number | null>(null);
  const newestNo = quotation.current.versionNo;
  const viewingNewest = selectedNo === null || selectedNo === newestNo;
  const canViewItinerary = hasPermission(user, permissionKey("itineraries", "view"));
  const canViewCustomer = hasPermission(user, permissionKey("customers", "view"));
  const canViewEnquiry = hasPermission(user, permissionKey("enquiries", "view"));

  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="quotation-heading">
      <Link
        to={canViewEnquiry ? enquiryPath(quotation.enquiryId) : "/trips/quotations"}
        className="text-sm text-accent hover:underline"
      >
        ← Back to {canViewEnquiry ? "enquiry" : "quotations"}
      </Link>
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="quotation-heading" className="text-2xl font-semibold text-foreground">
            Quotation {quotation.number}
          </h1>
          <StateBadge state={quotation.current.state} />
        </div>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Option</dt>
            <dd>
              {canViewItinerary ? (
                <Link
                  to={itineraryEditorPath(quotation.itineraryId)}
                  className="text-accent hover:underline"
                >
                  {optionHeading({
                    optionNo: quotation.itineraryOptionNo,
                    title: quotation.itineraryTitle,
                  })}
                </Link>
              ) : (
                `Option ${optionLetter(quotation.itineraryOptionNo)} – ${quotation.itineraryTitle}`
              )}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Customer</dt>
            <dd>
              {canViewCustomer ? (
                <Link
                  to={`/sales/customers/${quotation.customerId}`}
                  className="text-accent hover:underline"
                >
                  Open customer record
                </Link>
              ) : (
                "Customer record not visible to you"
              )}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Owner</dt>
            <dd>{quotation.owner.name}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Last updated</dt>
            <dd>{formatDateTime(quotation.updatedAt)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Grand total</dt>
            <dd>
              {quotation.grandTotalPaise === null
                ? "Not priced"
                : formatPaiseInr(quotation.grandTotalPaise)}
            </dd>
          </div>
        </dl>
      </header>

      <VersionHistory
        versions={quotation.versions}
        selectedNo={viewingNewest ? newestNo : selectedNo}
        newestNo={newestNo}
        onSelect={(versionNo) => setSelectedNo(versionNo === newestNo ? null : versionNo)}
      />

      {viewingNewest ? (
        <>
          <VersionSection quotation={quotation} version={quotation.current} />
          <QuotationActions quotation={quotation} version={quotation.current} />
        </>
      ) : (
        <SelectedVersion quotation={quotation} versionNo={selectedNo ?? newestNo} />
      )}

      <SharePanel quotation={quotation} />

      <ConversionPanel quotation={quotation} />

      <section aria-labelledby="share-history-heading" className="space-y-3">
        <h2 id="share-history-heading" className="text-lg font-semibold text-foreground">
          Share history
        </h2>
        <ShareHistory quotationId={quotation.id} />
      </section>
    </section>
  );
}

function VersionSection({
  quotation,
  version,
}: {
  quotation: QuotationDetail;
  version: QuotationVersion;
}) {
  const sharedVersion = quotation.sharing?.versionNo;
  const approvedWithoutShare = version.state === "APPROVED" && sharedVersion !== version.versionNo;
  return (
    <div className="space-y-6">
      <VersionView version={version} />
      {approvedWithoutShare ? (
        <PdfControls
          quotationId={quotation.id}
          quotationNumber={quotation.number}
          versionNo={version.versionNo}
          pdf={null}
        />
      ) : null}
    </div>
  );
}

/** Read-only older version. The API answers 404 to any version outside the caller's scope. */
function SelectedVersion({
  quotation,
  versionNo,
}: {
  quotation: QuotationDetail;
  versionNo: number;
}) {
  const version = useQuery({
    queryKey: quotationKeys.version(quotation.id, versionNo),
    queryFn: ({ signal }) => quotationsApi.getVersion(quotation.id, versionNo, signal),
  });
  if (version.isPending) return <LoadingState label="Loading version" />;
  if (version.isError) {
    if (isApiError(version.error) && version.error.status === 404) {
      return (
        <p role="alert" className="text-sm text-danger">
          {quotationLoadMessage(version.error)}
        </p>
      );
    }
    return <ApiErrorView error={version.error} onRetry={() => void version.refetch()} />;
  }
  return (
    <div className="space-y-6">
      <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
        Viewing version {versionNo} read-only. Actions apply to the latest version (
        {QUOTATION_STATE_LABELS[quotation.current.state]}).
      </p>
      <VersionSection quotation={quotation} version={version.data} />
    </div>
  );
}
