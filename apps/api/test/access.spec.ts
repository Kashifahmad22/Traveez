import type { INestApplication } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/create-app";
import { listRoutes } from "../src/access/route-inventory";
import { LogCapture } from "./support/log-capture";
import { TestRoutesModule, UnguardedRoutesModule, testEnv } from "./support/fixtures";

describe("route inventory and boot-time guard assertion", () => {
  it("lists the health route as public", async () => {
    const app: INestApplication = await createApp({
      env: testEnv(),
      logStream: new LogCapture().stream,
      extraModules: [TestRoutesModule],
    });
    try {
      const routes = listRoutes(app);
      expect(routes).toContainEqual({ method: "GET", path: "/health", guard: { kind: "public" } });
      expect(routes).toContainEqual({
        method: "GET",
        path: "/test/hotels",
        guard: { kind: "permission", permission: "hotels.view" },
      });
    } finally {
      await app.close();
    }
  });

  it("refuses to boot when a controller route has no guard metadata", async () => {
    await expect(
      createApp({
        env: testEnv(),
        logStream: new LogCapture().stream,
        extraModules: [UnguardedRoutesModule],
      }),
    ).rejects.toThrow(/GET \/test\/unguarded/);
  });
});
