import { describe, expect, it } from "vitest";
import { issueCsrfToken, verifyCsrf } from "../src/security/csrf";
import {
  burnPasswordCheck,
  hashPassword,
  needsRehash,
  verifyPassword,
} from "../src/security/password";
import { TooManyRequestsException } from "../src/access/exceptions";
import {
  CUSTOMER_LOOKUP_POLICY,
  CustomerLookupThrottle,
  InMemoryThrottleStore,
  LoginThrottle,
} from "../src/security/throttle";
import { generateToken, hashToken, safeEqual } from "../src/security/tokens";
import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  hotp,
  otpauthUrl,
  timeStep,
  totpAt,
  verifyTotp,
} from "../src/security/totp";

describe("password hashing (Argon2id)", () => {
  it("hashes with argon2id, verifies, and rejects wrong passwords", async () => {
    const h = await hashPassword("correct horse battery staple");
    expect(h.startsWith("$argon2id$v=19$m=65536,t=3,p=1$")).toBe(true);
    expect(await verifyPassword(h, "correct horse battery staple")).toBe(true);
    expect(await verifyPassword(h, "Correct horse battery staple")).toBe(false);
    expect(needsRehash(h)).toBe(false);
  });

  it("never throws on malformed hashes and flags weak params for rehash", async () => {
    expect(await verifyPassword("not-a-hash", "x")).toBe(false);
    expect(needsRehash("$argon2id$v=19$m=4096,t=1,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo")).toBe(true);
    expect(await burnPasswordCheck("anything")).toBe(false);
  });

  it("salts every hash", async () => {
    expect(await hashPassword("same password here")).not.toBe(
      await hashPassword("same password here"),
    );
  });
});

describe("tokens", () => {
  it("generates 256-bit base64url tokens and hashes them deterministically", () => {
    const t = generateToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateToken()).not.toBe(t);
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(t)).toBe(hashToken(t));
    expect(hashToken(t)).not.toContain(t);
  });

  it("safeEqual compares correctly including different lengths", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("TOTP (RFC 6238)", () => {
  // RFC 6238 Appendix B, SHA1 key "12345678901234567890"; 8-digit vectors.
  const key = Buffer.from("12345678901234567890", "ascii");
  const vectors: [number, string][] = [
    [59, "94287082"],
    [1111111109, "07081804"],
    [1111111111, "14050471"],
    [1234567890, "89005924"],
    [2000000000, "69279037"],
    [20000000000, "65353130"],
  ];

  it.each(vectors)("matches RFC vector at T=%i", (t, expected) => {
    expect(hotp(key, Math.floor(t / 30), 8)).toBe(expected);
  });

  it("base32 round-trips and secrets are 160-bit", () => {
    const s = generateTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(s)).toHaveLength(20);
    expect(base32Encode(key)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(() => base32Decode("1NVALID")).toThrow();
  });

  it("accepts current and ±1 step, rejects ±2 steps and malformed codes", () => {
    const secret = generateTotpSecret();
    const now = 1_765_000_000_000;
    expect(verifyTotp(secret, totpAt(secret, now), now, null)).toBe(timeStep(now));
    expect(verifyTotp(secret, totpAt(secret, now - 30_000), now, null)).toBe(timeStep(now) - 1);
    expect(verifyTotp(secret, totpAt(secret, now + 30_000), now, null)).toBe(timeStep(now) + 1);
    // Expired (two steps old) and too far in the future
    const old = totpAt(secret, now - 60_000);
    const future = totpAt(secret, now + 60_000);
    const current = totpAt(secret, now);
    const prev = totpAt(secret, now - 30_000);
    const next = totpAt(secret, now + 30_000);
    if (![current, prev, next].includes(old)) expect(verifyTotp(secret, old, now, null)).toBeNull();
    if (![current, prev, next].includes(future))
      expect(verifyTotp(secret, future, now, null)).toBeNull();
    for (const bad of ["12345", "1234567", "abcdef", "", " 12345"]) {
      expect(verifyTotp(secret, bad, now, null)).toBeNull();
    }
  });

  it("rejects replay of an already-used step", () => {
    const secret = generateTotpSecret();
    const now = 1_765_000_000_000;
    const code = totpAt(secret, now);
    const step = verifyTotp(secret, code, now, null);
    expect(step).not.toBeNull();
    expect(verifyTotp(secret, code, now, step)).toBeNull();
  });

  it("rejects a code generated for a different secret", () => {
    const now = 1_765_000_000_000;
    const a = generateTotpSecret();
    const b = generateTotpSecret();
    const code = totpAt(a, now);
    if (totpAt(b, now) !== code) expect(verifyTotp(b, code, now, null)).toBeNull();
  });

  it("builds an otpauth URL with issuer and parameters", () => {
    const url = otpauthUrl("JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", "owner@gharbeyond.in");
    expect(url.startsWith("otpauth://totp/Ghar%20Beyond%20ERP%3Aowner%40gharbeyond.in?")).toBe(
      true,
    );
    expect(url).toContain("secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP");
    expect(url).toContain("digits=6");
    expect(url).toContain("period=30");
  });
});

describe("CSRF signed double-submit", () => {
  const secret = "test-secret-at-least-32-bytes-long!!";
  const session = hashToken(generateToken());

  it("accepts matching header/cookie bound to the session", () => {
    const t = issueCsrfToken(secret, session);
    expect(verifyCsrf({ secret, sessionTokenHash: session, cookieToken: t, headerToken: t })).toBe(
      true,
    );
  });

  it("rejects missing header, mismatch, foreign session, tampering and wrong secret", () => {
    const t = issueCsrfToken(secret, session);
    const other = issueCsrfToken(secret, hashToken(generateToken()));
    expect(
      verifyCsrf({ secret, sessionTokenHash: session, cookieToken: t, headerToken: undefined }),
    ).toBe(false);
    expect(
      verifyCsrf({ secret, sessionTokenHash: session, cookieToken: t, headerToken: other }),
    ).toBe(false);
    expect(
      verifyCsrf({ secret, sessionTokenHash: session, cookieToken: other, headerToken: other }),
    ).toBe(false);
    const tampered = t.slice(0, -2) + (t.endsWith("AA") ? "BB" : "AA");
    expect(
      verifyCsrf({
        secret,
        sessionTokenHash: session,
        cookieToken: tampered,
        headerToken: tampered,
      }),
    ).toBe(false);
    expect(
      verifyCsrf({
        secret: "another-secret-value-32-bytes-long",
        sessionTokenHash: session,
        cookieToken: t,
        headerToken: t,
      }),
    ).toBe(false);
    expect(
      verifyCsrf({ secret, sessionTokenHash: session, cookieToken: "nodot", headerToken: "nodot" }),
    ).toBe(false);
  });
});

describe("login throttling", () => {
  const now = 1_000_000;

  it("locks an email after 5 failures for the rest of the 15-minute window", () => {
    const t = new LoginThrottle(new InMemoryThrottleStore());
    for (let i = 0; i < 5; i++) {
      expect(t.check("a@x.in", "1.1.1.1", now)).toBeNull();
      t.recordFailure("a@x.in", "1.1.1.1", now);
    }
    expect(t.check("a@x.in", "1.1.1.1", now + 1000)).toBe(899);
    expect(t.check("a@x.in", "2.2.2.2", now + 1000)).not.toBeNull(); // different IP, same email
    expect(t.check("b@x.in", "1.1.1.1", now + 1000)).toBeNull(); // other email unaffected
    expect(t.check("a@x.in", "1.1.1.1", now + 15 * 60 * 1000)).toBeNull(); // window expired
  });

  it("locks an IP after 30 failures across many emails", () => {
    const t = new LoginThrottle(new InMemoryThrottleStore());
    for (let i = 0; i < 30; i++) t.recordFailure(`u${i}@x.in`, "9.9.9.9", now);
    expect(t.check("fresh@x.in", "9.9.9.9", now)).not.toBeNull();
    expect(t.check("fresh@x.in", "8.8.8.8", now)).toBeNull();
  });

  it("success clears the email counter", () => {
    const t = new LoginThrottle(new InMemoryThrottleStore());
    for (let i = 0; i < 4; i++) t.recordFailure("a@x.in", "1.1.1.1", now);
    t.recordSuccess("a@x.in");
    t.recordFailure("a@x.in", "1.1.1.1", now);
    expect(t.check("a@x.in", "1.1.1.1", now)).toBeNull();
  });
});

describe("customer lookup throttle (CRM-1, D-062)", () => {
  it("allows 30 lookups per employee in 10 minutes, then 429 until the window ends", () => {
    const t = new CustomerLookupThrottle(new InMemoryThrottleStore());
    const start = 1_000_000;
    for (let i = 0; i < CUSTOMER_LOOKUP_POLICY.max; i++) t.hit("emp-1", start + i);
    expect(CUSTOMER_LOOKUP_POLICY).toEqual({ windowMs: 600_000, max: 30 });
    let err: unknown;
    try {
      t.hit("emp-1", start + 60_000);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(TooManyRequestsException);
    expect((err as TooManyRequestsException).retryAfterSeconds).toBe(540);
    // Another employee has their own budget.
    expect(() => t.hit("emp-2", start + 60_000)).not.toThrow();
    // A new window starts after 10 minutes.
    expect(() => t.hit("emp-1", start + 600_000)).not.toThrow();
  });

  it("take(units) is all-or-nothing: a request larger than the remaining budget consumes nothing (D-066)", () => {
    const t = new CustomerLookupThrottle(new InMemoryThrottleStore());
    const start = 1_000_000;
    t.take("emp-1", start, 6); // a create with 6 numbers
    for (let i = 0; i < 20; i++) t.hit("emp-1", start + 1); // 26 used, 4 left
    expect(() => t.take("emp-1", start + 2, 5)).toThrow(TooManyRequestsException);
    // Nothing was consumed by the refused request: exactly 4 units are still available.
    expect(() => t.take("emp-1", start + 3, 4)).not.toThrow();
    expect(() => t.hit("emp-1", start + 4)).toThrow(TooManyRequestsException);
    // Zero units (a phone change that only reorders numbers) never throws, even when exhausted.
    expect(() => t.take("emp-1", start + 5, 0)).not.toThrow();
  });
});
