import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QUOTATION_WHATSAPP_ATTACH_NOTICE, type QuotationDetail } from "@ghar/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { customersApi } from "@/features/customers/api/customers-api";
import { customerKeys } from "@/features/customers/query-keys";
import { quotationsApi, type WhatsappShareResult } from "../api/quotations-api";
import { quotationKeys } from "../query-keys";
import { quotationMutationMessage } from "../messages";
import { downloadBlob, pdfFileName } from "./pdf-actions";

export interface WhatsappShareDialogProps {
  quotation: QuotationDetail;
  versionNo: number;
  quotationNumber: string;
  /** customers.view: lets the dialog offer the customer's alternate numbers. */
  canViewCustomer: boolean;
  onClose: () => void;
}

/** Click-to-chat. The app builds the link and records it; the employee attaches the PDF in WhatsApp. */
export function WhatsappShareDialog({
  quotation,
  versionNo,
  quotationNumber,
  canViewCustomer,
  onClose,
}: WhatsappShareDialogProps) {
  const queryClient = useQueryClient();
  const customer = useQuery({
    queryKey: customerKeys.detail(quotation.customerId),
    queryFn: ({ signal }) => customersApi.get(quotation.customerId, signal),
    enabled: canViewCustomer,
  });
  const numbers = customer.data
    ? [
        customer.data.phoneE164,
        ...customer.data.alternatePhones.filter((p) => p !== customer.data?.phoneE164),
      ]
    : [];
  const [chosen, setChosen] = useState<string | undefined>();
  const selected = chosen ?? numbers[0];
  const [result, setResult] = useState<WhatsappShareResult | null>(null);
  const [status, setStatus] = useState<string | undefined>();
  const [downloadError, setDownloadError] = useState<string | undefined>();

  const create = useMutation({
    mutationFn: () => {
      const primary = customer.data?.phoneE164;
      const explicit = selected !== undefined && selected !== primary ? selected : undefined;
      return quotationsApi.createWhatsappShare(quotation.id, versionNo, explicit);
    },
    onSuccess: (share) => {
      setResult(share);
      void queryClient.invalidateQueries({ queryKey: quotationKeys.shares(quotation.id) });
    },
  });

  const markShared = useMutation({
    mutationFn: () => {
      if (!result) throw new Error("No share to mark");
      return quotationsApi.markShared(quotation.id, result.share.id);
    },
    onSuccess: () => {
      setStatus("Recorded as marked sent by you. This is not a delivery receipt.");
      void queryClient.invalidateQueries({ queryKey: quotationKeys.shares(quotation.id) });
    },
  });

  function openWhatsapp() {
    if (!result) return;
    window.open(result.waLink, "_blank", "noopener,noreferrer");
  }

  async function downloadPdf() {
    setDownloadError(undefined);
    try {
      const blob = await quotationsApi.pdfBlob(quotation.id, versionNo);
      downloadBlob(blob, pdfFileName(quotationNumber, versionNo));
    } catch (failure) {
      setDownloadError(quotationMutationMessage(failure));
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Share on WhatsApp"
      description="Click-to-chat opens WhatsApp with the message. It cannot attach the PDF."
      size="lg"
    >
      {result === null ? (
        <div className="space-y-4">
          {canViewCustomer && numbers.length > 0 ? (
            <div className="space-y-2">
              <Label htmlFor="whatsapp-number">Send to</Label>
              <Select
                id="whatsapp-number"
                value={selected}
                onChange={(event) => setChosen(event.target.value)}
              >
                {numbers.map((number, index) => (
                  <option key={number} value={number}>
                    {index === 0 ? `Primary: ${number}` : `Alternate: ${number}`}
                  </option>
                ))}
              </Select>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              The customer's primary number will be used.
            </p>
          )}
          {create.isError ? (
            <p role="alert" className="text-sm text-danger">
              {quotationMutationMessage(create.error)}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => create.mutate(undefined)}
              disabled={create.isPending}
            >
              {create.isPending ? "Preparing..." : "Prepare WhatsApp message"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div
            role="note"
            className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
          >
            <p className="font-medium">Attach the PDF yourself</p>
            <p>{QUOTATION_WHATSAPP_ATTACH_NOTICE}</p>
            <div className="mt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => void downloadPdf()}>
                Download PDF
              </Button>
              {downloadError ? (
                <p role="alert" className="mt-2 text-danger">
                  {downloadError}
                </p>
              ) : null}
            </div>
          </div>
          <div className="space-y-1">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Message
            </p>
            <p className="whitespace-pre-wrap rounded-md border border-border bg-muted p-3 text-sm text-foreground">
              {result.message}
            </p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={openWhatsapp}>
              Open WhatsApp
            </Button>
            <Button
              type="button"
              onClick={() => markShared.mutate(undefined)}
              disabled={markShared.isPending || status !== undefined}
            >
              I've sent it in WhatsApp
            </Button>
          </div>
          {markShared.isError ? (
            <p role="alert" className="text-sm text-danger">
              {quotationMutationMessage(markShared.error)}
            </p>
          ) : null}
          {status ? (
            <p role="status" className="text-sm text-success">
              {status}
            </p>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}
