import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import {
  type CurrentUser,
  type LoginResponse,
  activateAccountRequestSchema,
  changePasswordRequestSchema,
  loginRequestSchema,
  totpEnrollmentConfirmRequestSchema,
  totpVerifyRequestSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { Authenticated, Public } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { AllowPendingSession, Auth, type AuthedRequest } from "../access/request-auth.decorator";
import { ENV } from "../config/env.token";
import type { Env } from "../config/env";
import { ZodPipe } from "../common/zod.pipe";
import { PrismaService } from "../db/prisma.service";
import { issueCsrfToken } from "../security/csrf";
import { AuthService, type ClientMeta } from "./auth.service";
import { clearAuthCookies, setAuthCookies } from "./cookies";
import { MeService } from "./me.service";

function clientMeta(req: Request): ClientMeta {
  const id = (req as AuthedRequest).id;
  return {
    ip: req.ip,
    userAgent: req.headers["user-agent"],
    requestId: id === undefined ? undefined : String(id),
  };
}

@Controller()
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(MeService) private readonly me: MeService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post("auth/login")
  @HttpCode(200)
  @Public()
  async login(
    @Body(ZodPipe(loginRequestSchema)) body: z.output<typeof loginRequestSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResponse> {
    const { response, session } = await this.auth.login(body.email, body.password, clientMeta(req));
    setAuthCookies(res, this.env, session.token, session.csrf, session.expiresAt);
    return response;
  }

  @Post("auth/logout")
  @HttpCode(200)
  @Authenticated()
  @AllowPendingSession()
  async logout(
    @Auth() a: RequestAuth,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true }> {
    await this.auth.logout(
      {
        userId: a.principal.userId,
        organizationId: a.principal.organizationId,
        sessionId: a.sessionId,
      },
      clientMeta(req),
    );
    clearAuthCookies(res, this.env);
    return { ok: true };
  }

  /** Re-issues the CSRF cookie for the current session (e.g. after the SPA reloads). */
  @Get("auth/csrf")
  @Authenticated()
  @AllowPendingSession()
  async csrf(
    @Auth() a: RequestAuth,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ csrfToken: string }> {
    const token = issueCsrfToken(this.env.SESSION_SECRET, a.sessionTokenHash);
    const s = await this.prisma.session.findUniqueOrThrow({ where: { id: a.sessionId } });
    res.cookie("gb_csrf", token, {
      secure: this.env.COOKIE_SECURE,
      sameSite: "lax",
      path: "/",
      expires: s.expiresAt,
    });
    return { csrfToken: token };
  }

  @Post("auth/totp/enroll/start")
  @HttpCode(200)
  @Authenticated()
  @AllowPendingSession()
  startEnrollment(@Auth() a: RequestAuth) {
    return this.auth.startEnrollment(a.principal.userId, a.principal.organizationId, a.email);
  }

  @Post("auth/totp/enroll/confirm")
  @HttpCode(200)
  @Authenticated()
  @AllowPendingSession()
  async confirmEnrollment(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(totpEnrollmentConfirmRequestSchema))
    body: z.output<typeof totpEnrollmentConfirmRequestSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true }> {
    const rotated = await this.auth.confirmEnrollment(
      {
        userId: a.principal.userId,
        organizationId: a.principal.organizationId,
        sessionId: a.sessionId,
      },
      body.code,
      clientMeta(req),
    );
    if (rotated) setAuthCookies(res, this.env, rotated.token, rotated.csrf, rotated.expiresAt);
    return { ok: true };
  }

  @Post("auth/totp/verify")
  @HttpCode(200)
  @Authenticated()
  @AllowPendingSession()
  async verify(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(totpVerifyRequestSchema)) body: z.output<typeof totpVerifyRequestSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true }> {
    const s = await this.auth.verifySecondFactor(
      {
        userId: a.principal.userId,
        organizationId: a.principal.organizationId,
        sessionId: a.sessionId,
      },
      body.code,
      clientMeta(req),
    );
    setAuthCookies(res, this.env, s.token, s.csrf, s.expiresAt);
    return { ok: true };
  }

  @Post("auth/password/change")
  @HttpCode(200)
  @Authenticated()
  async changePassword(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(changePasswordRequestSchema)) body: z.output<typeof changePasswordRequestSchema>,
    @Req() req: Request,
  ): Promise<{ ok: true }> {
    await this.auth.changePassword(
      {
        userId: a.principal.userId,
        organizationId: a.principal.organizationId,
        sessionId: a.sessionId,
        email: a.email,
      },
      body.currentPassword,
      body.newPassword,
      clientMeta(req),
    );
    return { ok: true };
  }

  /** Public: the invited employee sets a password. No session is created; they log in afterwards. */
  @Post("auth/activate")
  @HttpCode(200)
  @Public()
  async activate(
    @Body(ZodPipe(activateAccountRequestSchema))
    body: z.output<typeof activateAccountRequestSchema>,
    @Req() req: Request,
  ): Promise<{ ok: true }> {
    await this.auth.activate(body.token, body.password, clientMeta(req));
    return { ok: true };
  }

  @Get("me")
  @Authenticated()
  async getMe(@Auth() a: RequestAuth): Promise<CurrentUser> {
    const s = await this.prisma.session.findUniqueOrThrow({ where: { id: a.sessionId } });
    return this.me.build(a.principal, a.name, a.email, s.expiresAt);
  }
}
