/**
 * CSRF protection: signed double-submit cookie (OWASP CSRF Prevention Cheat Sheet).
 * token = nonce "." HMAC(secret, sessionTokenHash + "!" + nonce)
 * The token sits in a readable cookie (gb_csrf); the SPA echoes it in the `x-csrf-token` header on every
 * unsafe request. The server checks header == cookie AND that the HMAC binds the token to the current
 * session, so a token from another session (or one planted by a sibling subdomain) is rejected.
 * SameSite=Lax on the session cookie is a second layer, not the primary control.
 */
import { generateToken, hmacSha256, safeEqual } from "./tokens";

export const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);

export function issueCsrfToken(secret: string, sessionTokenHash: string): string {
  const nonce = generateToken();
  return `${nonce}.${hmacSha256(secret, `${sessionTokenHash}!${nonce}`)}`;
}

export function verifyCsrf(params: {
  secret: string;
  sessionTokenHash: string;
  cookieToken: string | undefined;
  headerToken: string | undefined;
}): boolean {
  const { secret, sessionTokenHash, cookieToken, headerToken } = params;
  if (!cookieToken || !headerToken) return false;
  if (!safeEqual(cookieToken, headerToken)) return false;
  const dot = headerToken.indexOf(".");
  if (dot <= 0) return false;
  const nonce = headerToken.slice(0, dot);
  const mac = headerToken.slice(dot + 1);
  return safeEqual(mac, hmacSha256(secret, `${sessionTokenHash}!${nonce}`));
}
