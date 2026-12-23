/**
 * File name for a stored invoice or credit-note PDF: "DINV/2026-27/0001" becomes "DINV-2026-27-0001.pdf".
 * The name is built from the server's number only; the server does not choose it on these routes.
 */
export function documentPdfFileName(documentNumber: string): string {
  return `${documentNumber.replace(/[^A-Za-z0-9-]+/g, "-")}.pdf`;
}
