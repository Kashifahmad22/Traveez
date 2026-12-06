import { defineConfig, devices } from "@playwright/test";

/**
 * E2E runs against a real API and PostgreSQL (freshly migrated and seeded). The orchestrator starts the
 * servers; this config does not start them (no webServer block).
 */
const chromeChannel = process.env.PLAYWRIGHT_CHROME_CHANNEL;

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:5173",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...(chromeChannel ? { channel: chromeChannel } : {}),
      },
    },
  ],
});
