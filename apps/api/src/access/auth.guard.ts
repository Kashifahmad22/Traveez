import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
  type RouteGuard,
} from "@ghar/contracts";
import { ENV } from "../config/env.token";
import type { Env } from "../config/env";
import { SessionService } from "../auth/session.service";
import { SAFE_METHODS, verifyCsrf } from "../security/csrf";
import { can } from "./access-core";
import { AuthRequiredException, CsrfRejectedException } from "./auth-exceptions";
import { ROUTE_GUARD_KEY } from "./decorators";
import { PermissionDeniedException } from "./exceptions";
import { PrincipalService } from "./principal.service";
import { ALLOW_PENDING_SESSION_KEY, type AuthedRequest } from "./request-auth.decorator";

/**
 * The single global guard (EMPLOYEE_ACCESS §8). Order of checks:
 * 1. route metadata (missing metadata → deny; boot also refuses unguarded routes)
 * 2. session cookie → valid, unrevoked, unexpired session (else 401)
 * 3. user still ACTIVE with an employee record (else 401), principal loaded fresh from the DB
 * 4. pending (password-only) sessions may only reach @AllowPendingSession routes (else 401 TOTP_REQUIRED)
 * 5. CSRF on every unsafe method (else 403)
 * 6. module/action permission or owner check (else 403 naming the permission)
 * Record scope is enforced afterwards inside the scoped repositories (out-of-scope → 404).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(PrincipalService) private readonly principals: PrincipalService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const handlers = [context.getHandler(), context.getClass()];
    const guard = this.reflector.getAllAndOverride<RouteGuard | undefined>(
      ROUTE_GUARD_KEY,
      handlers,
    );
    if (!guard) throw new AuthRequiredException();
    if (guard.kind === "public") return true;

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token) throw new AuthRequiredException();

    const session = await this.sessions.resolve(token);
    if (!session) throw new AuthRequiredException("SESSION_EXPIRED");

    const loaded = await this.principals.load(session.userId);
    if (!loaded || loaded.principal.organizationId !== session.organizationId) {
      await this.sessions.revoke(session.id, "user_inactive");
      throw new AuthRequiredException("SESSION_EXPIRED");
    }

    const allowPending = this.reflector.getAllAndOverride<boolean | undefined>(
      ALLOW_PENDING_SESSION_KEY,
      handlers,
    );
    if (session.state !== "ACTIVE" && !allowPending)
      throw new AuthRequiredException("TOTP_REQUIRED");

    if (!SAFE_METHODS.has(req.method.toUpperCase())) {
      const header = req.headers[CSRF_HEADER_NAME];
      const ok = verifyCsrf({
        secret: this.env.SESSION_SECRET,
        sessionTokenHash: session.tokenHash,
        cookieToken: cookies[CSRF_COOKIE_NAME],
        headerToken: typeof header === "string" ? header : undefined,
      });
      if (!ok) throw new CsrfRejectedException();
    }

    req.auth = { ...loaded, sessionId: session.id, sessionTokenHash: session.tokenHash };

    if (guard.kind === "authenticated") return true;
    if (guard.kind === "owner") {
      if (!loaded.principal.isOwner) throw new ForbiddenException();
      return true;
    }
    if (!can(loaded.principal, guard.permission))
      throw new PermissionDeniedException(guard.permission);
    return true;
  }
}
