import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { InvalidInputException } from "../access/exceptions";
import type { LoginResponse } from "@ghar/contracts";
import { AuthRequiredException } from "../access/auth-exceptions";
import { TooManyRequestsException } from "../access/exceptions";
import { PrincipalService, requiresSecondFactor } from "../access/principal.service";
import { AuditService } from "../audit/audit.service";
import { ENV } from "../config/env.token";
import type { Env } from "../config/env";
import { PrismaService } from "../db/prisma.service";
import type { SessionState } from "../generated/prisma/client";
import { issueCsrfToken } from "../security/csrf";
import { FieldCrypto } from "../security/field-crypto";
import { burnPasswordCheck, hashPassword, needsRehash, verifyPassword } from "../security/password";
import { InMemoryThrottleStore, LoginThrottle } from "../security/throttle";
import { hashToken } from "../security/tokens";
import { generateTotpSecret, otpauthUrl, verifyTotp } from "../security/totp";
import { MeService } from "./me.service";
import { SessionService } from "./session.service";

export interface ClientMeta {
  ip?: string | undefined;
  userAgent?: string | undefined;
  requestId?: string | undefined;
}

/** What the controller needs to set cookies after a state change. */
export interface IssuedSession {
  token: string;
  csrf: string;
  expiresAt: Date;
}

const ENROLLMENT_TTL_MS = 10 * 60 * 1000;

@Injectable()
export class AuthService {
  /** Login throttling (D-038): per email and per IP. */
  private readonly loginThrottle = new LoginThrottle(new InMemoryThrottleStore());
  /** Separate budget for second-factor attempts, keyed by user id. */
  private readonly totpThrottle = new LoginThrottle(new InMemoryThrottleStore());
  private readonly crypto: FieldCrypto;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(PrincipalService) private readonly principals: PrincipalService,
    @Inject(MeService) private readonly me: MeService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.crypto = new FieldCrypto(env.FIELD_ENCRYPTION_KEY);
  }

  private issue(token: string, tokenHash: string, expiresAt: Date): IssuedSession {
    return { token, csrf: issueCsrfToken(this.env.SESSION_SECRET, tokenHash), expiresAt };
  }

  // ---- Login ---------------------------------------------------------------

  async login(
    email: string,
    password: string,
    meta: ClientMeta,
  ): Promise<{ response: LoginResponse; session: IssuedSession }> {
    const ip = meta.ip ?? "unknown";
    const now = Date.now();
    const wait = this.loginThrottle.check(email, ip, now);
    if (wait !== null) throw new TooManyRequestsException(wait);

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        organizationId: true,
        status: true,
        passwordHash: true,
        permissionsVersion: true,
        totp: { select: { enabledAt: true } },
      },
    });

    // Same work and same answer whether the email is unknown, inactive or the password is wrong.
    const ok =
      user && user.status === "ACTIVE" && user.passwordHash
        ? await verifyPassword(user.passwordHash, password)
        : await burnPasswordCheck(password);
    if (!ok || !user || !user.passwordHash) {
      this.loginThrottle.recordFailure(email, ip, now);
      if (user) {
        await this.audit.record(this.prisma, {
          organizationId: user.organizationId,
          actorUserId: user.id,
          actorIp: meta.ip,
          action: "LOGIN_FAILED",
          entityType: "User",
          entityId: user.id,
          requestId: meta.requestId,
        });
      }
      throw new AuthRequiredException();
    }

    const loaded = await this.principals.load(user.id);
    if (!loaded) throw new AuthRequiredException();
    this.loginThrottle.recordSuccess(email);

    if (needsRehash(user.passwordHash)) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: await hashPassword(password) },
      });
    }

    const totpEnabled = user.totp?.enabledAt != null;
    const state: SessionState = totpEnabled
      ? "PENDING_TOTP"
      : requiresSecondFactor(loaded.principal)
        ? "PENDING_TOTP_ENROLLMENT"
        : "ACTIVE";

    const created = await this.sessions.create(user, state, meta);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
      await this.audit.record(tx, {
        organizationId: user.organizationId,
        actorUserId: user.id,
        actorIp: meta.ip,
        action: state === "ACTIVE" ? "LOGIN_SUCCEEDED" : "LOGIN_PASSWORD_VERIFIED",
        entityType: "User",
        entityId: user.id,
        after: { sessionState: state },
        requestId: meta.requestId,
      });
    });

    const session = this.issue(created.token, created.tokenHash, created.expiresAt);
    if (state === "PENDING_TOTP") return { response: { status: "TOTP_REQUIRED" }, session };
    if (state === "PENDING_TOTP_ENROLLMENT") {
      return { response: { status: "TOTP_ENROLLMENT_REQUIRED" }, session };
    }
    const user$ = await this.me.build(
      loaded.principal,
      loaded.name,
      loaded.email,
      created.expiresAt,
    );
    return { response: { status: "AUTHENTICATED", user: user$ }, session };
  }

  // ---- Second factor -------------------------------------------------------

  async startEnrollment(
    userId: string,
    organizationId: string,
    email: string,
  ): Promise<{ otpauthUrl: string; secretBase32: string; expiresAt: string }> {
    const existing = await this.prisma.totpCredential.findUnique({ where: { userId } });
    if (existing?.enabledAt) throw new BadRequestException("TOTP already enrolled");
    const secret = generateTotpSecret();
    const expiresAt = new Date(Date.now() + ENROLLMENT_TTL_MS);
    const data = { pendingSecretEnc: this.crypto.encrypt(secret), pendingExpiresAt: expiresAt };
    await this.prisma.totpCredential.upsert({
      where: { userId },
      create: { userId, organizationId, ...data },
      update: data,
    });
    return {
      otpauthUrl: otpauthUrl(secret, email),
      secretBase32: secret,
      expiresAt: expiresAt.toISOString(),
    };
  }

  /** Confirms enrolment with the first valid code; upgrades the session (rotated) if it was pending. */
  async confirmEnrollment(
    auth: { userId: string; organizationId: string; sessionId: string },
    code: string,
    meta: ClientMeta,
  ): Promise<IssuedSession | null> {
    this.assertTotpBudget(auth.userId);
    const cred = await this.prisma.totpCredential.findUnique({ where: { userId: auth.userId } });
    if (!cred?.pendingSecretEnc || !cred.pendingExpiresAt || cred.pendingExpiresAt <= new Date()) {
      throw invalidCode();
    }
    const step = verifyTotp(this.crypto.decrypt(cred.pendingSecretEnc), code, Date.now(), null);
    if (step === null) {
      this.totpThrottle.recordFailure(auth.userId, `user:${auth.userId}`, Date.now());
      throw invalidCode();
    }
    const session = await this.prisma.session.findUniqueOrThrow({ where: { id: auth.sessionId } });
    await this.prisma.$transaction(async (tx) => {
      await tx.totpCredential.update({
        where: { userId: auth.userId },
        data: {
          secretEnc: cred.pendingSecretEnc,
          pendingSecretEnc: null,
          pendingExpiresAt: null,
          enabledAt: new Date(),
          lastUsedStep: BigInt(step),
        },
      });
      await this.audit.record(tx, {
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        actorIp: meta.ip,
        action: "TOTP_ENROLLED",
        entityType: "User",
        entityId: auth.userId,
        requestId: meta.requestId,
      });
    });
    this.totpThrottle.recordSuccess(auth.userId);
    return session.state === "ACTIVE" ? null : this.rotateToActive(auth, meta);
  }

  /** Verifies the second factor for a PENDING_TOTP session and rotates it to ACTIVE. */
  async verifySecondFactor(
    auth: { userId: string; organizationId: string; sessionId: string },
    code: string,
    meta: ClientMeta,
  ): Promise<IssuedSession> {
    this.assertTotpBudget(auth.userId);
    const session = await this.prisma.session.findUniqueOrThrow({ where: { id: auth.sessionId } });
    if (session.state !== "PENDING_TOTP") throw new BadRequestException("No pending second factor");
    const cred = await this.prisma.totpCredential.findUnique({ where: { userId: auth.userId } });
    if (!cred?.secretEnc || !cred.enabledAt) throw invalidCode();
    const last = cred.lastUsedStep === null ? null : Number(cred.lastUsedStep);
    const step = verifyTotp(this.crypto.decrypt(cred.secretEnc), code, Date.now(), last);
    if (step === null) {
      this.totpThrottle.recordFailure(auth.userId, `user:${auth.userId}`, Date.now());
      throw invalidCode();
    }
    // Atomic replay guard: only one request can advance lastUsedStep to this step.
    const advanced = await this.prisma.totpCredential.updateMany({
      where: {
        userId: auth.userId,
        OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: BigInt(step) } }],
      },
      data: { lastUsedStep: BigInt(step) },
    });
    if (advanced.count !== 1) throw invalidCode();
    this.totpThrottle.recordSuccess(auth.userId);
    return this.rotateToActive(auth, meta);
  }

  private assertTotpBudget(userId: string): void {
    // Per-user counters only (a shared key would let failures by one user lock out everyone).
    const wait = this.totpThrottle.check(userId, `user:${userId}`, Date.now());
    if (wait !== null) throw new TooManyRequestsException(wait);
  }

  /** Session fixation defence: the pending token is revoked and a fresh ACTIVE token issued. */
  private async rotateToActive(
    auth: { userId: string; organizationId: string; sessionId: string },
    meta: ClientMeta,
  ): Promise<IssuedSession> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      select: { id: true, organizationId: true, permissionsVersion: true },
    });
    await this.sessions.revoke(auth.sessionId, "rotated_after_second_factor");
    const created = await this.sessions.create(user, "ACTIVE", meta);
    await this.audit.record(this.prisma, {
      organizationId: auth.organizationId,
      actorUserId: auth.userId,
      actorIp: meta.ip,
      action: "LOGIN_SUCCEEDED",
      entityType: "User",
      entityId: auth.userId,
      after: { secondFactor: true },
      requestId: meta.requestId,
    });
    return this.issue(created.token, created.tokenHash, created.expiresAt);
  }

  // ---- Logout & activation -------------------------------------------------

  async logout(
    auth: { userId: string; organizationId: string; sessionId: string },
    meta: ClientMeta,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.sessions.revoke(auth.sessionId, "logout", tx);
      await this.audit.record(tx, {
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        actorIp: meta.ip,
        action: "LOGOUT",
        entityType: "User",
        entityId: auth.userId,
        requestId: meta.requestId,
      });
    });
  }

  /**
   * Changes the caller's own password. Verifies the current password (throttled like login), stores a
   * new Argon2id hash, and revokes every OTHER session of the user. The current session survives.
   */
  async changePassword(
    auth: { userId: string; organizationId: string; sessionId: string; email: string },
    currentPassword: string,
    newPassword: string,
    meta: ClientMeta,
  ): Promise<void> {
    const ip = meta.ip ?? "unknown";
    const wait = this.loginThrottle.check(auth.email, ip, Date.now());
    if (wait !== null) throw new TooManyRequestsException(wait);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      select: { passwordHash: true },
    });
    if (!user.passwordHash || !(await verifyPassword(user.passwordHash, currentPassword))) {
      this.loginThrottle.recordFailure(auth.email, ip, Date.now());
      throw new InvalidInputException([
        {
          path: "currentPassword",
          code: "invalid_password",
          message: "Current password is incorrect",
        },
      ]);
    }
    this.loginThrottle.recordSuccess(auth.email);
    const passwordHash = await hashPassword(newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: auth.userId }, data: { passwordHash } });
      const others = await tx.session.updateMany({
        where: { userId: auth.userId, revokedAt: null, NOT: { id: auth.sessionId } },
        data: { revokedAt: new Date(), revokedReason: "password_changed" },
      });
      await this.audit.record(tx, {
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        actorIp: meta.ip,
        action: "PASSWORD_CHANGED",
        entityType: "User",
        entityId: auth.userId,
        after: { otherSessionsRevoked: others.count },
        requestId: meta.requestId,
      });
    });
  }

  /** Invited employee sets their password with the single-use activation token. */
  async activate(token: string, password: string, meta: ClientMeta): Promise<void> {
    const invite = await this.prisma.userInvitation.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: { select: { status: true } } },
    });
    const now = new Date();
    if (
      !invite ||
      invite.usedAt !== null ||
      invite.revokedAt !== null ||
      invite.expiresAt <= now ||
      invite.user.status !== "INVITED"
    ) {
      throw invalidActivation();
    }
    const passwordHash = await hashPassword(password);
    await this.prisma.$transaction(async (tx) => {
      // Conditional update: a token can only ever be consumed once, even under concurrency.
      const used = await tx.userInvitation.updateMany({
        where: { id: invite.id, usedAt: null },
        data: { usedAt: now },
      });
      if (used.count !== 1) throw invalidActivation();
      await tx.user.update({
        where: { id: invite.userId },
        data: { passwordHash, status: "ACTIVE" },
      });
      await this.audit.record(tx, {
        organizationId: invite.organizationId,
        actorUserId: invite.userId,
        actorIp: meta.ip,
        action: "EMPLOYEE_ACTIVATED",
        entityType: "User",
        entityId: invite.userId,
        requestId: meta.requestId,
      });
    });
  }
}

function invalidCode(): InvalidInputException {
  return new InvalidInputException([
    { path: "code", code: "invalid_totp", message: "Invalid or expired code" },
  ]);
}

function invalidActivation(): InvalidInputException {
  return new InvalidInputException([
    { path: "token", code: "invalid_activation", message: "Invalid or expired activation link" },
  ]);
}
