/**
 * Reads the download filename from a Content-Disposition header (CRM-6 exports send
 * `attachment; filename="customers-2026-12-10.csv"`). Only plain ASCII names made of letters, digits,
 * dot, dash and underscore are accepted, so a header can never pick a path or odd characters for the
 * saved file. Anything else returns undefined and the caller treats the response as invalid.
 */
const SAFE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;

export function filenameFromContentDisposition(header: string | null): string | undefined {
  if (!header) return undefined;
  const quoted = /filename="([^"]*)"/i.exec(header);
  const bare = /filename=([^;"\s]+)/i.exec(header);
  const raw = quoted?.[1] ?? bare?.[1];
  if (raw === undefined) return undefined;
  return SAFE_FILENAME.test(raw) ? raw : undefined;
}
