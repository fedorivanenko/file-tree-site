import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./test",
  testMatch: "browser.spec.ts",
  workers: 1,
  // One that passes the second time is reported as flaky.
  retries: process.env.CI ? 1 : 0,
  use: { actionTimeout: 8000 },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
