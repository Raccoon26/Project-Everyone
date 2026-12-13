import { defineConfig } from "@playwright/test";

const port = Number(process.env.FOUNDATION_PORT ?? "4381");
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error("FOUNDATION_PORT must be an integer from 1024 to 65535");
}

const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
  testDir: "./tests/browser",
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 3,
  use: { baseURL },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    {
      name: "firefox",
      testMatch: "**/design-system.spec.ts",
      use: { browserName: "firefox" },
    },
    {
      name: "webkit",
      testMatch: "**/design-system.spec.ts",
      use: { browserName: "webkit" },
    },
  ],
  webServer: {
    command: `node tools/design-review-server.mjs ${port}`,
    url: baseURL,
    reuseExistingServer: false,
  },
});
