import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/config/env";

describe("environment validation", () => {
  it("applies defaults for NODE_ENV and API_PORT", () => {
    const env = loadEnv({
      DATABASE_URL: "postgresql://x",
      APP_ORIGIN: "http://localhost:5173",
    });
    expect(env).toEqual({
      NODE_ENV: "development",
      API_PORT: 3000,
      DATABASE_URL: "postgresql://x",
      APP_ORIGIN: "http://localhost:5173",
    });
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
