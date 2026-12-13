import { defineConfig } from "@playwright/test";

const port = Number(process.env.FOUNDATION_PORT ?? "4381");
if (!Number.isInteger(port) || port < 1024 || port > 65533) {
  throw new Error("FOUNDATION_PORT must be an integer from 1024 to 65533");
}

const browsers = ["chromium", "firefox", "webkit"] as const;
const baseURL = (offset: number) => `http://127.0.0.1:${port + offset}`;
export default defineConfig({
  testDir: "./tests/browser",
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 3,
  projects: [
    ...browsers.map((browserName) => ({
      name: browserName,
      testMatch:
        browserName === "chromium"
          ? ["**/design-system.spec.ts", "**/foundation.spec.ts"]
          : "**/design-system.spec.ts",
      use: { browserName, baseURL: baseURL(0) },
    })),
    ...browsers.map((browserName) => ({
      name: `portal-${browserName}`,
      testMatch: "**/web-navigation.spec.ts",
      use: { browserName, baseURL: baseURL(1) },
    })),
    {
      name: "navigation-fixture",
      testMatch: "**/navigation-fixture.spec.ts",
      use: { browserName: "chromium", baseURL: baseURL(2) },
    },
  ],
  webServer: ["review", "product", "fixture"].map((mode, offset) => ({
    command: `node tools/design-review-server.mjs ${port + offset} ${mode}`,
    url: baseURL(offset),
    reuseExistingServer: false,
  })),
});
