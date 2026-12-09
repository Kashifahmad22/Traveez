import { useQuery } from "@tanstack/react-query";
import type { QuotationShare } from "@ghar/contracts";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { formatDateTime } from "@/lib/format-date";
import { quotationsApi } from "../api/quotations-api";
import { shareStatusText } from "../labels";
import { quotationKeys } from "../query-keys";

/** Share history, newest first. Status text never claims delivery or a read receipt. */
export function ShareHistory({ quotationId }: { quotationId: string }) {
  const shares = useQuery({
    queryKey: quotationKeys.shares(quotationId),
    queryFn: ({ signal }) => quotationsApi.listShares(quotationId, signal),
  });
  if (shares.isPending) return <LoadingState label="Loading share history" />;
  if (shares.isError) {
    return <ApiErrorView error={shares.error} onRetry={() => void shares.refetch()} />;
  }
  const items = shares.data.items;
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">Nothing has been shared on WhatsApp yet.</p>
    );
  }
  return (
    <ul
      className="divide-y divide-border rounded-md border border-border bg-surface"
      aria-label="Share history"
    >
      {items.map((share) => (
        <ShareRow key={share.id} share={share} />
      ))}
    </ul>
  );
}

function ShareRow({ share }: { share: QuotationShare }) {
  const markedOn = share.markedSharedAt ? formatDateTime(share.markedSharedAt) : undefined;
  return (
    <li className="space-y-1 p-3 text-sm">
      <p className="font-medium text-foreground">
        Version {share.versionNo} · WhatsApp to {share.recipientPhoneMasked}
      </p>
      <p className="text-muted-foreground">
        Link created by {share.createdBy.name} on {formatDateTime(share.createdAt)}
      </p>
      <p className="text-foreground">
        {shareStatusText(share.status, share.markedSharedBy?.name, markedOn)}
      </p>
    </li>
  );
}
