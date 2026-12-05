import type { Response } from "express";
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from "@ghar/contracts";
import type { Env } from "../config/env";

/** Session cookie: httpOnly (JS cannot read it), Secure, SameSite=Lax. CSRF cookie is readable by design. */
export function setAuthCookies(
  res: Response,
  env: Env,
  token: string,
  csrf: string,
  expiresAt: Date,
): void {
  const common = {
    secure: env.COOKIE_SECURE,
    sameSite: "lax" as const,
    path: "/",
    expires: expiresAt,
  };
  res.cookie(SESSION_COOKIE_NAME, token, { ...common, httpOnly: true });
  res.cookie(CSRF_COOKIE_NAME, csrf, { ...common, httpOnly: false });
}

export function clearAuthCookies(res: Response, env: Env): void {
  const common = { secure: env.COOKIE_SECURE, sameSite: "lax" as const, path: "/" };
  res.clearCookie(SESSION_COOKIE_NAME, { ...common, httpOnly: true });
  res.clearCookie(CSRF_COOKIE_NAME, common);
}
