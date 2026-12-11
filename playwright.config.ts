import { config as loadDotenv } from "dotenv";
import { defineConfig, devices } from "@playwright/test";

// Locally the API settings come from apps/api/.env; CI provides them as environment variables.
loadDotenv({ path: "apps/api/.env", quiet: true });

const databaseUrl = process.env.E2E_DATABASE_URL;
if (!databaseUrl) throw new Error("Set E2E_DATABASE_URL to a disposable database.");
const jwtSecret = process.env.E2E_JWT_SECRET ?? process.env.JWT_SECRET;
if (!jwtSecret) throw new Error("Set JWT_SECRET (or E2E_JWT_SECRET).");
if (!process.env.DEMO_PASSWORD) throw new Error("Set DEMO_PASSWORD (the seeded accounts use it).");

const apiEnv = {
  NODE_ENV: "production",
  PORT: "3100",
  DATABASE_URL: databaseUrl,
  JWT_SECRET: jwtSecret,
  LOG_LEVEL: "warn",
  TRUST_PROXY: "1",
  PATH: process.env.PATH ?? "",
};

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  timeout: 90_000,
  use: {
    baseURL: "http://localhost:4173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      // PW_CHANNEL=msedge runs against an installed Edge instead of a downloaded Chromium.
      use: { ...devices["Desktop Chrome"], channel: process.env.PW_CHANNEL || undefined },
    },
  ],
  webServer: [
    {
      command: "node apps/api/dist/server.js",
      url: "http://localhost:3100/health",
      env: apiEnv,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: "npm run preview -w apps/web -- --strictPort",
      url: "http://localhost:4173",
      env: { VITE_API_PROXY: "http://localhost:3100", PATH: process.env.PATH ?? "" },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
