/**
 * Login throttling: fixed-window failure counters per normalised email and per client IP.
 * - 5 failures per email within 15 min → that email is locked for the rest of the window
 * - 30 failures per IP within 15 min → that IP is locked for the rest of the window
 * Successful login clears the email counter (not the IP counter).
 *
 * MVP runs a single API instance, so the default store is in-memory (D-038). A Postgres-backed store
 * implementing the same interface is required before running more than one instance.
 */
import { TooManyRequestsException } from "../access/exceptions";

export interface ThrottleStore {
  get(key: string, nowMs: number): { count: number; windowEndsMs: number } | undefined;
  /** Adds `by` (default 1) to the key's count in the current window, starting a window if none. */
  increment(
    key: string,
    nowMs: number,
    windowMs: number,
    by?: number,
  ): { count: number; windowEndsMs: number };
  clear(key: string): void;
}

export class InMemoryThrottleStore implements ThrottleStore {
  private readonly map = new Map<string, { count: number; windowEndsMs: number }>();

  get(key: string, nowMs: number) {
    const v = this.map.get(key);
    if (!v) return undefined;
    if (v.windowEndsMs <= nowMs) {
      this.map.delete(key);
      return undefined;
    }
    return v;
  }

  increment(key: string, nowMs: number, windowMs: number, by = 1) {
    const cur = this.get(key, nowMs);
    const next = cur
      ? { ...cur, count: cur.count + by }
      : { count: by, windowEndsMs: nowMs + windowMs };
    this.map.set(key, next);
    return next;
  }

  clear(key: string) {
    this.map.delete(key);
  }
}

export const LOGIN_POLICY = {
  windowMs: 15 * 60 * 1000,
  maxPerEmail: 5,
  maxPerIp: 30,
} as const;

export class LoginThrottle {
  constructor(
    private readonly store: ThrottleStore,
    private readonly policy: typeof LOGIN_POLICY = LOGIN_POLICY,
  ) {}

  /** Returns seconds to wait if blocked, otherwise null. Call BEFORE checking the password. */
  check(email: string, ip: string, nowMs: number): number | null {
    const e = this.store.get(`email:${email}`, nowMs);
    const i = this.store.get(`ip:${ip}`, nowMs);
    const blockedUntil = Math.max(
      e && e.count >= this.policy.maxPerEmail ? e.windowEndsMs : 0,
      i && i.count >= this.policy.maxPerIp ? i.windowEndsMs : 0,
    );
    return blockedUntil > nowMs ? Math.ceil((blockedUntil - nowMs) / 1000) : null;
  }

  recordFailure(email: string, ip: string, nowMs: number): void {
    this.store.increment(`email:${email}`, nowMs, this.policy.windowMs);
    this.store.increment(`ip:${ip}`, nowMs, this.policy.windowMs);
  }

  recordSuccess(email: string): void {
    this.store.clear(`email:${email}`);
  }
}

/**
 * Phone-probing throttle (D-062, D-066): one fixed-window budget per employee, shared by
 * GET /customers/lookup, POST /customer-access-requests and customer create/phone changes, so
 * learning whether numbers belong to a customer is bounded whichever route is used. One unit per
 * number whose holder a request would reveal. In-memory like the login throttle (single API
 * instance, D-038).
 */
export const CUSTOMER_LOOKUP_POLICY = { windowMs: 10 * 60 * 1000, max: 30 } as const;

export class CustomerLookupThrottle {
  constructor(
    private readonly store: ThrottleStore,
    private readonly policy: typeof CUSTOMER_LOOKUP_POLICY = CUSTOMER_LOOKUP_POLICY,
  ) {}

  /** Counts one unit (a lookup or an access request); 429 with Retry-After once the budget is spent. */
  hit(employeeId: string, nowMs: number): void {
    this.take(employeeId, nowMs, 1);
  }

  /**
   * Takes `units` from the employee's window budget, all or nothing: a request that needs more than
   * remains is refused with 429 (Retry-After) and consumes nothing. Zero units never throws.
   */
  take(employeeId: string, nowMs: number, units: number): void {
    if (units <= 0) return;
    const key = `customer-lookup:${employeeId}`;
    const cur = this.store.get(key, nowMs);
    if ((cur?.count ?? 0) + units > this.policy.max) {
      const endsMs = cur?.windowEndsMs ?? nowMs + this.policy.windowMs;
      throw new TooManyRequestsException(Math.ceil((endsMs - nowMs) / 1000));
    }
    this.store.increment(key, nowMs, this.policy.windowMs, units);
  }
}
