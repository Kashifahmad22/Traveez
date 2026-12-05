import { createParamDecorator, type ExecutionContext, SetMetadata } from "@nestjs/common";
import type { Request } from "express";
import type { RequestAuth } from "./principal.service";

export type AuthedRequest = Request & { auth?: RequestAuth; id?: string | number };

/** Injects the authenticated RequestAuth (set by AuthGuard). */
export const Auth = createParamDecorator((_data: unknown, ctx: ExecutionContext): RequestAuth => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  if (!req.auth) throw new Error("Auth() used on a route without an authenticated guard");
  return req.auth;
});

export const ALLOW_PENDING_SESSION_KEY = "ghar:allowPendingSession";
/**
 * Lets a route accept a session that has passed the password step but not yet TOTP
 * (only TOTP enrolment/verification, CSRF refresh and logout use it).
 */
export const AllowPendingSession = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ALLOW_PENDING_SESSION_KEY, true);
