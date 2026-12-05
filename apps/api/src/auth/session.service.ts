import { Inject, Injectable } from "@nestjs/common";
import { ENV } from "../config/env.token";
import type { Env } from "../config/env";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { SessionState } from "../generated/prisma/client";
import { generateToken, hashToken } from "../security/tokens";

/** Pending (password-only) sessions are short-lived. */
const PENDING_TTL_MS = 10 * 60 * 1000;
/** lastSeenAt is refreshed at most this often to avoid a write per request. */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export interface ResolvedSession {
  id: string;
  userId: string;
  organizationId: string;
  state: SessionState;
  tokenHash: string;
}

@Injectable()
export class SessionService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Creates a session and returns the raw token (for the cookie). Only its hash is stored. */
  async create(
    user: { id: string; organizationId: string; permissionsVersion: number },
    state: SessionState,
    meta: { ip?: string | undefined; userAgent?: string | undefined },
    now = new Date(),
  ): Promise<{ token: string; tokenHash: string; expiresAt: Date }> {
    const token = generateToken();
    const tokenHash = hashToken(token);
    const ttl = state === "ACTIVE" ? this.env.SESSION_TTL_HOURS * 3600_000 : PENDING_TTL_MS;
    const expiresAt = new Date(now.getTime() + ttl);
    await this.prisma.session.create({
      data: {
        organizationId: user.organizationId,
        userId: user.id,
        tokenHash,
        state,
        permissionsVersion: user.permissionsVersion,
        expiresAt,
        ...(meta.ip ? { ip: meta.ip.slice(0, 64) } : {}),
        ...(meta.userAgent ? { userAgent: meta.userAgent.slice(0, 256) } : {}),
      },
    });
    return { token, tokenHash, expiresAt };
  }

  /** Valid = exists, not revoked, not expired. Returns null otherwise (caller answers 401). */
  async resolve(token: string, now = new Date()): Promise<ResolvedSession | null> {
    if (token.length < 32 || token.length > 128) return null;
    const tokenHash = hashToken(token);
    const s = await this.prisma.session.findUnique({ where: { tokenHash } });
    if (!s || s.revokedAt !== null || s.expiresAt <= now) return null;
    if (now.getTime() - s.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
      await this.prisma.session.update({ where: { id: s.id }, data: { lastSeenAt: now } });
    }
    return {
      id: s.id,
      userId: s.userId,
      organizationId: s.organizationId,
      state: s.state,
      tokenHash,
    };
  }

  /** Upgrades a pending session in place after a successful second factor. */
  async activate(sessionId: string, now = new Date()): Promise<void> {
    await this.prisma.session.update({
      where: { id: sessionId },
      data: {
        state: "ACTIVE",
        expiresAt: new Date(now.getTime() + this.env.SESSION_TTL_HOURS * 3600_000),
      },
    });
  }

  async revoke(sessionId: string, reason: string, tx: Tx = this.prisma): Promise<void> {
    await tx.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }

  /** Revokes every live session of a user (deactivation, password change, privilege escalation). */
  async revokeAllForUser(userId: string, reason: string, tx: Tx = this.prisma): Promise<number> {
    const r = await tx.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    return r.count;
  }
}
