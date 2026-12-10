/**
 * Saves a blob the server sent (CSV exports) under the filename the server chose. The browser builds
 * nothing itself: the bytes come from the API client, the name from its Content-Disposition header.
 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  // Revoke after the click has been handled; the download keeps its own reference to the data.
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
