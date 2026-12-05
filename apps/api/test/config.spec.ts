import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/config/env";

describe("environment validation", () => {
  const secrets = {
    SESSION_SECRET: "s".repeat(40),
    FIELD_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  };

  it("applies secure defaults (NODE_ENV, API_PORT, COOKIE_SECURE=true, 12h sessions)", () => {
    const env = loadEnv({
      DATABASE_URL: "postgresql://x",
      APP_ORIGIN: "http://localhost:5173",
      ...secrets,
    });
    expect(env).toEqual({
      NODE_ENV: "development",
      API_PORT: 3000,
      DATABASE_URL: "postgresql://x",
      APP_ORIGIN: "http://localhost:5173",
      ...secrets,
      COOKIE_SECURE: true,
      SESSION_TTL_HOURS: 12,
    });
  });

  it("refuses to start without strong secrets and never echoes them", () => {
    const base = { DATABASE_URL: "postgresql://x", APP_ORIGIN: "http://localhost:5173" };
    expect(() => loadEnv(base)).toThrow(/SESSION_SECRET[\s\S]*FIELD_ENCRYPTION_KEY/);
    let message = "";
    try {
      loadEnv({
        ...base,
        SESSION_SECRET: "short-secret-value",
        FIELD_ENCRYPTION_KEY: Buffer.alloc(16).toString("base64"),
      });
    } catch (e) {
      message = String(e);
    }
    expect(message).toMatch(/at least 32 characters[\s\S]*32 bytes/);
    expect(message).not.toContain("short-secret-value");
  });

  it("fails fast naming the bad keys, never echoing their values", () => {
    const secret = "postgresql://ghar:TOP-SECRET-PW@db/prod";
    let message = "";
    try {
      loadEnv({ DATABASE_URL: "", APP_ORIGIN: "not-a-url-TOP-SECRET-PW", API_PORT: "abc" });
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toContain("DATABASE_URL");
    expect(message).toContain("APP_ORIGIN");
    expect(message).toContain("API_PORT");
    expect(message).not.toContain("TOP-SECRET-PW");
    expect(message).not.toContain(secret);
  });
});
