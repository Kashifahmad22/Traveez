import { Badge } from "@/components/ui/badge";
import { formatPaiseInr } from "../money";
import {
  TCS_CHECKING_TEXT,
  TCS_CHECK_FAILED_TEXT,
  TCS_PROVISIONAL_TEXT,
  TCS_REGION_LABEL,
  TCS_RULE_MISSING_RECEIPT_TEXT,
  tcsCollectSentence,
  tcsRateLabel,
} from "./tcs-copy";
import { useTcsPreview } from "./use-tcs-preview";

export interface TcsPreviewRegionProps {
  bookingId: string;
  /** Both null until the amount and date are valid and the status is RECEIVED: no request is made. */
  amountPaise: string | null;
  receivedOn: string | null;
}

/**
 * "TCS on this receipt" in the Record payment dialog. Shows the server's preview only when the booking collects TCS
 * (`applicable`); a booking without TCS shows nothing once the answer arrives. Nothing is computed here.
 */
export function TcsPreviewRegion({ bookingId, amountPaise, receivedOn }: TcsPreviewRegionProps) {
  const preview = useTcsPreview(bookingId, amountPaise, receivedOn);
  if (!preview.active) return null;
  if (preview.isError) {
    return (
      <p role="alert" className="text-sm text-danger">
        {TCS_CHECK_FAILED_TEXT}
      </p>
    );
  }
  if (!preview.settled || preview.isPending || !preview.data) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {TCS_CHECKING_TEXT}
      </p>
    );
  }
  const answer = preview.data;
  if (!answer.applicable || answer.tcs === null) return null;
  const tcs = answer.tcs;

  if (tcs.status === "RULE_NOT_CONFIGURED") {
    return (
      <section
        aria-label={TCS_REGION_LABEL}
        className="space-y-2 rounded-md border border-border bg-muted p-3"
      >
        <h3 className="text-sm font-medium text-foreground">{TCS_REGION_LABEL}</h3>
        <p className="text-sm text-foreground">{TCS_RULE_MISSING_RECEIPT_TEXT}</p>
      </section>
    );
  }

  return (
    <section
      aria-label={TCS_REGION_LABEL}
      className="space-y-2 rounded-md border border-border bg-muted p-3"
    >
      <h3 className="text-sm font-medium text-foreground">{TCS_REGION_LABEL}</h3>
      <dl className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
        <div className="flex items-baseline gap-2">
          <dt className="text-sm text-muted-foreground">{tcsRateLabel(tcs.rateBps)}</dt>
          <dd className="text-sm font-medium tabular-nums text-foreground">
            {formatPaiseInr(tcs.tcsPaise)}
          </dd>
        </div>
      </dl>
      <p className="text-sm text-foreground">{tcsCollectSentence(tcs.tcsPaise, tcs.basePaise)}</p>
      {tcs.estimate ? (
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="info">Provisional</Badge>
          <p className="text-xs text-muted-foreground">{TCS_PROVISIONAL_TEXT}</p>
        </div>
      ) : null}
    </section>
  );
}
