/**
 * CRM-1: customer phone numbers and search terms never reach request logs. Own file because
 * nestjs-pino keeps the first application's log stream for the whole test file.
 */
import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/create-app";
import { LogCapture } from "./support/log-capture";
import { testEnv } from "./support/fixtures";

const apps: INestApplication[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("customer phone numbers and searches stay out of request logs (CRM-1)", () => {
  it("redacts the phone and q query values but keeps the path and other parameters", async () => {
    const logs = new LogCapture();
    const app = await createApp({ env: testEnv(), logStream: logs.stream });
    apps.push(app);

    await request(app.getHttpServer()).get(
      "/api/v1/health?phone=%2B91%2098765-43210&q=Sharma%20Family&page=2",
    );
    await request(app.getHttpServer()).get("/api/v1/health?q=9876501234&phone=09876543210");

    const output = logs.text();
    expect(output).toContain("/api/v1/health?phone=[Redacted]&q=[Redacted]&page=2");
    for (const leaked of ["98765", "Sharma", "9876501234", "09876543210"]) {
      expect(output).not.toContain(leaked);
    }
  });
});
