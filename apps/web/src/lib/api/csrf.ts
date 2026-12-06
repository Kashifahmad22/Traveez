import { CSRF_COOKIE_NAME } from "@ghar/contracts";

/**
 * CSRF (signed double-submit, see apps/api/src/security/csrf.ts):
 * - The API sets a readable `gb_csrf` cookie with every session it issues (login, TOTP verify,
 *   enrolment confirm) and on `GET /auth/csrf`. The token is bound to the current session.
 * - Every unsafe request must echo the cookie value in the `x-csrf-token` header.
 * - The value is read from the cookie at request time and never copied into storage or long-lived
 *   state, so a session rotation (or a login in another tab) is picked up automatically.
 * The web app and the API share an origin, so `document.cookie` can see the API's cookie.
 */
export function readCsrfCookie(cookieString: string = document.cookie): string | undefined {
  for (const part of cookieString.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== CSRF_COOKIE_NAME) continue;
    const raw = part.slice(eq + 1).trim();
    if (raw === "") return undefined;
    try {
      return decodeURIComponent(raw);
    } catch {
      return undefined;
    }
  }
  return undefined;
}
