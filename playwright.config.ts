import { defineConfig } from "@playwright/test";

const port = Number(process.env.FOUNDATION_PORT ?? "4381");
if (!Number.isInteger(port) || port < 1024 || port > 65530) {
  throw new Error("FOUNDATION_PORT must be an integer from 1024 to 65530");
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
      use: { browserName, locale: "ko-KR", baseURL: baseURL(0) },
    })),
    ...browsers.map((browserName) => ({
      name: `portal-${browserName}`,
      testMatch: ["**/web-navigation.spec.ts", "**/learning-public.spec.ts"],
      use: { browserName, locale: "ko-KR", baseURL: baseURL(1) },
    })),
    {
      name: "navigation-fixture",
      testMatch: "**/navigation-fixture.spec.ts",
      use: { browserName: "chromium", locale: "ko-KR", baseURL: baseURL(2) },
    },
    ...browsers.map((browserName) => ({
      name: "localization-" + browserName,
      testMatch: "**/localization.spec.ts",
      use: { browserName, locale: "ko-KR", baseURL: baseURL(3) },
    })),
    ...browsers.map((browserName) => ({
      name: "questions-" + browserName,
      testMatch: "**/questions.spec.ts",
      use: { browserName, locale: "en-US", baseURL: baseURL(5) },
    })),
    ...browsers.map((browserName) => ({
      name: "learning-" + browserName,
      testMatch: ["**/learning.spec.ts", "**/media.spec.ts"],
      use: { browserName, locale: "en-US", baseURL: baseURL(4) },
    })),
  ],
  webServer: [
    "review",
    "product",
    "fixture",
    "locales",
    "learning",
    "questions",
  ].map((mode, offset) => ({
    command: `node tools/design-review-server.mjs ${port + offset} ${mode}`,
    url: baseURL(offset),
    reuseExistingServer: false,
  })),
});
