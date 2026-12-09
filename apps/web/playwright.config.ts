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
  // `auth` activates the seeded owner; `admin` signs in as that owner, so it depends on `auth`.
  projects: [
    {
      name: "auth",
      testMatch: /auth\.spec\.ts$/,
      use: {
        ...devices["Desktop Chrome"],
        ...(chromeChannel ? { channel: chromeChannel } : {}),
      },
    },
    {
      name: "admin",
      testMatch: /admin\.spec\.ts$/,
      dependencies: ["auth"],
      use: {
        ...devices["Desktop Chrome"],
        ...(chromeChannel ? { channel: chromeChannel } : {}),
      },
    },
    {
      // Runs after `admin` so the owner's authenticator steps never overlap (the server rejects reused codes).
      name: "customers",
      testMatch: /customers\.spec\.ts$/,
      dependencies: ["admin"],
      use: {
        ...devices["Desktop Chrome"],
        ...(chromeChannel ? { channel: chromeChannel } : {}),
      },
    },
    {
      // CRM-4 enquiries. After `customers`, so the owner's authenticator steps never overlap.
      name: "enquiries",
      testMatch: /enquiries\.spec\.ts$/,
      dependencies: ["customers"],
      use: {
        ...devices["Desktop Chrome"],
        ...(chromeChannel ? { channel: chromeChannel } : {}),
      },
    },
    {
      // SUP-1 supplier directory. After `enquiries`, so the owner's authenticator steps never overlap.
      name: "suppliers",
      testMatch: /suppliers\.spec\.ts$/,
      dependencies: ["enquiries"],
      use: {
        ...devices["Desktop Chrome"],
        ...(chromeChannel ? { channel: chromeChannel } : {}),
      },
    },
    {
      // ENG-1 hotel and vehicle catalogue and the picker. After `suppliers`, so the owner's steps never overlap.
      name: "catalog",
      testMatch: /catalog\.spec\.ts$/,
      dependencies: ["suppliers"],
      use: {
        ...devices["Desktop Chrome"],
        ...(chromeChannel ? { channel: chromeChannel } : {}),
      },
    },
    {
      // ENG-2 itinerary builder on the enquiry. After `catalog`, so the owner's authenticator steps never overlap.
      name: "itineraries",
      testMatch: /itineraries\.spec\.ts$/,
      dependencies: ["catalog"],
      use: {
        ...devices["Desktop Chrome"],
        ...(chromeChannel ? { channel: chromeChannel } : {}),
      },
    },
    {
      // QUO-001/QUO-002 quotations, PDF and manual WhatsApp sharing. After `itineraries`, so the owner's steps never overlap.
      name: "quotations",
      testMatch: /quotations\.spec\.ts$/,
      dependencies: ["itineraries"],
      use: {
        ...devices["Desktop Chrome"],
        ...(chromeChannel ? { channel: chromeChannel } : {}),
      },
    },
  ],
});
