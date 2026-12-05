import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import pino from "pino";
import { createApp } from "../src/create-app";
import { REDACT_PATHS } from "../src/logging/logger.config";
import { LogCapture } from "./support/log-capture";
import { testEnv } from "./support/fixtures";

const apps: INestApplication[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("request logging redaction", () => {
  it("writes the request line but never the Cookie value", async () => {
    const logs = new LogCapture();
    const app = await createApp({ env: testEnv(), logStream: logs.stream });
    apps.push(app);

    const secretCookie = "gb_session=SUPER-SECRET-SESSION-VALUE-42";
    await request(app.getHttpServer())
      .get("/api/v1/health")
      .set("Cookie", secretCookie)
      .set("Authorization", "Bearer SUPER-SECRET-BEARER-99")
      .set("X-CSRF-Token", "SUPER-SECRET-CSRF-7");

    const output = logs.text();
    expect(output).toContain("/api/v1/health"); // the log line exists, so the assertion is meaningful
    expect(output).not.toContain("SUPER-SECRET-SESSION-VALUE-42");
    expect(output).not.toContain("SUPER-SECRET-BEARER-99");
    expect(output).not.toContain("SUPER-SECRET-CSRF-7");
    expect(output).toContain("[Redacted]");
  });
});

describe("secret keys at any depth (up to the configured depth)", () => {
  it("redacts password, token, secret, totpCode and newPassword in nested log objects", () => {
    const logs = new LogCapture();
    const logger = pino({ redact: { paths: REDACT_PATHS, censor: "[Redacted]" } }, logs.stream);
    logger.info({
      password: "P1",
      newPassword: "P2",
      totpCode: "123456",
      nested: { token: "T1", deeper: { secret: "S1", list: { totpCode: "123789" } } },
      visible: "ok-value",
    });
    const output = logs.text();
    for (const leaked of ["P1", "P2", "123456", "T1", "S1", "123789"]) {
      expect(output).not.toContain(`"${leaked}"`);
    }
    expect(output).toContain("ok-value");
  });
});
