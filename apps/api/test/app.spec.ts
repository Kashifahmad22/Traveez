import type { INestApplication } from "@nestjs/common";
import {
  notFoundErrorSchema,
  problemSchema,
  unauthorizedErrorSchema,
  validationErrorSchema,
  forbiddenErrorSchema,
} from "@ghar/contracts";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/create-app";
import { LogCapture } from "./support/log-capture";
import { TestRoutesModule, testEnv } from "./support/fixtures";

const apps: INestApplication[] = [];

async function boot(): Promise<INestApplication> {
  const app = await createApp({
    env: testEnv(),
    logStream: new LogCapture().stream,
    extraModules: [TestRoutesModule],
  });
  apps.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("health", () => {
  it("returns 200 {status: ok} with an x-request-id header", async () => {
    const app = await boot();
    const res = await request(app.getHttpServer()).get("/api/v1/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
    expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("echoes a valid client x-request-id and ignores an unsafe one", async () => {
    const app = await boot();
    const echoed = await request(app.getHttpServer())
      .get("/api/v1/health")
      .set("x-request-id", "abc-123");
    expect(echoed.headers["x-request-id"]).toBe("abc-123");

    const unsafe = await request(app.getHttpServer())
      .get("/api/v1/health")
      .set("x-request-id", "bad id with spaces!");
    expect(unsafe.headers["x-request-id"]).not.toContain("spaces");
    expect(unsafe.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("problem+json errors", () => {
  it("unknown route → 404 NOT_FOUND with the fixed detail and no hints", async () => {
    const app = await boot();
    const res = await request(app.getHttpServer()).get("/api/v1/does-not-exist/123");
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    const body = notFoundErrorSchema.parse(res.body);
    expect(body.correlationId).toBe(res.headers["x-request-id"]);
    expect(JSON.stringify(res.body)).not.toContain("does-not-exist");
  });

  it("a @Requires route is 401 UNAUTHENTICATED when no session is present", async () => {
    const app = await boot();
    const res = await request(app.getHttpServer()).get("/api/v1/test/hotels");
    expect(res.status).toBe(401);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    unauthorizedErrorSchema.parse(res.body);
    expect(res.body.code).toBe("UNAUTHENTICATED");
  });

  it("ZodPipe → 400 VALIDATION_FAILED with fieldErrors", async () => {
    const app = await boot();
    const res = await request(app.getHttpServer())
      .post("/api/v1/test/zod")
      .send({ name: "", travelDate: "2026-13-40" });
    expect(res.status).toBe(400);
    const body = validationErrorSchema.parse(res.body);
    expect(body.fieldErrors.map((e) => e.path).sort()).toEqual(["name", "travelDate"]);
  });

  it("malformed JSON → 400 VALIDATION_FAILED (malformed_request), not 500", async () => {
    const app = await boot();
    const res = await request(app.getHttpServer())
      .post("/api/v1/test/zod")
      .set("content-type", "application/json")
      .send("{not json");
    expect(res.status).toBe(400);
    expect(validationErrorSchema.parse(res.body).fieldErrors[0]?.code).toBe("malformed_request");
  });

  it("PermissionDeniedException → 403 FORBIDDEN with requiredPermission", async () => {
    const app = await boot();
    const res = await request(app.getHttpServer()).get("/api/v1/test/forbidden");
    expect(res.status).toBe(403);
    expect(forbiddenErrorSchema.parse(res.body).requiredPermission).toBe("hotels.view");
  });

  it("unexpected errors → generic 500 with no message, stack or secret", async () => {
    const app = await boot();
    const res = await request(app.getHttpServer()).get("/api/v1/test/boom");
    expect(res.status).toBe(500);
    const body = problemSchema.parse(res.body);
    expect(body.code).toBe("INTERNAL_ERROR");
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("/srv/secret");
    expect(text).not.toContain("at ");
  });
});

describe("HTTP hardening (orchestrator review fixes)", () => {
  it("sends security headers and no x-powered-by", async () => {
    const app = await boot();
    const res = await request(app.getHttpServer()).get("/api/v1/health");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-security-policy"]).toBeDefined();
  });

  it("rejects oversized JSON bodies as a 400 problem, not 500", async () => {
    const app = await boot();
    const res = await request(app.getHttpServer())
      .post("/api/v1/health")
      .set("content-type", "application/json")
      .send(JSON.stringify({ blob: "x".repeat(200_000) }));
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors[0].code).toBe("too_large");
    expect(problemSchema.safeParse(res.body).success).toBe(true);
  });
});
