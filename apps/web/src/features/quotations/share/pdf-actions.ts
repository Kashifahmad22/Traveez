/** Filename for a stored quotation PDF: "Q-2026-0001-v2.pdf". */
export function pdfFileName(quotationNumber: string, versionNo: number): string {
  return `${quotationNumber}-v${versionNo}.pdf`;
}

/**
 * Saves a Blob the user asked for. The object URL is revoked after a delay so browsers that start the
 * download asynchronously still have it.
 */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
