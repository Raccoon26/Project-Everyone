import { defineConfig } from "@playwright/test";

const port = Number(process.env.FOUNDATION_PORT ?? "4381");
if (!Number.isInteger(port) || port < 1024 || port > 65529) {
  throw new Error("FOUNDATION_PORT must be an integer from 1024 to 65529");
}

const browsers = ["chromium", "firefox", "webkit"] as const;
const workers = Number(process.env.PE_BROWSER_WORKERS ?? 3);
if (!Number.isInteger(workers) || workers < 1)
  throw new Error("PE_BROWSER_WORKERS must be a positive integer");
const baseURL = (offset: number) => `http://127.0.0.1:${port + offset}`;
const installedChromium = process.env.PE_CHROMIUM_EXECUTABLE;
const browser = (browserName: (typeof browsers)[number]) => ({
  browserName,
  ...(browserName === "chromium" && installedChromium
    ? {
        launchOptions: {
          executablePath: installedChromium,
          args: ["--disable-crashpad", "--disable-background-networking"],
        },
      }
    : {}),
});
export default defineConfig({
  testDir: "./tests/browser",
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers,
  outputDir: process.env.PE_TEST_OUTPUT ?? "test-results",
  projects: [
    ...browsers.map((browserName) => ({
      name: browserName,
      testMatch:
        browserName === "chromium"
          ? ["**/design-system.spec.ts", "**/foundation.spec.ts"]
          : "**/design-system.spec.ts",
      use: { ...browser(browserName), locale: "ko-KR", baseURL: baseURL(0) },
    })),
    ...browsers.map((browserName) => ({
      name: `portal-${browserName}`,
      testMatch: [
        "**/web-navigation.spec.ts",
        "**/learning-public.spec.ts",
        "**/progress-public.spec.ts",
        "**/review-public.spec.ts",
        "**/planning-public.spec.ts",
        "**/knowledge-public.spec.ts",
        "**/account-public.spec.ts",
        "**/offline-public.spec.ts",
        "**/material-search-public.spec.ts",
        "**/laboratory-public.spec.ts",
        "**/education-public.spec.ts",
        "**/printing-public.spec.ts",
        "**/editorial-public.spec.ts",
        "**/beta-public.spec.ts",
      ],
      use: { ...browser(browserName), locale: "ko-KR", baseURL: baseURL(1) },
    })),
    {
      name: "navigation-fixture",
      testMatch: "**/navigation-fixture.spec.ts",
      use: { ...browser("chromium"), locale: "ko-KR", baseURL: baseURL(2) },
    },
    ...browsers.map((browserName) => ({
      name: "localization-" + browserName,
      testMatch: "**/localization.spec.ts",
      use: { ...browser(browserName), locale: "ko-KR", baseURL: baseURL(3) },
    })),
    ...browsers.map((browserName) => ({
      name: "questions-" + browserName,
      testMatch: "**/questions.spec.ts",
      use: { ...browser(browserName), locale: "en-US", baseURL: baseURL(5) },
    })),
    ...browsers.map((browserName) => ({
      name: "grading-" + browserName,
      testMatch: [
        "**/grading.spec.ts",
        "**/progress.spec.ts",
        "**/review.spec.ts",
        "**/planning.spec.ts",
        "**/knowledge.spec.ts",
        "**/account.spec.ts",
        "**/sync.spec.ts",
        "**/offline.spec.ts",
        "**/material-search.spec.ts",
        "**/laboratory.spec.ts",
        "**/education.spec.ts",
        "**/printing.spec.ts",
        "**/editorial.spec.ts",
        "**/beta-review.spec.ts",
      ],
      use: { ...browser(browserName), locale: "en-US", baseURL: baseURL(6) },
    })),
    ...browsers.map((browserName) => ({
      name: "learning-" + browserName,
      testMatch: ["**/learning.spec.ts", "**/media.spec.ts"],
      use: { ...browser(browserName), locale: "en-US", baseURL: baseURL(4) },
    })),
  ],
  webServer: [
    "review",
    "product",
    "fixture",
    "locales",
    "learning",
    "questions",
    "grading",
  ].map((mode, offset) => ({
    command: `node tools/design-review-server.mjs ${port + offset} ${mode}`,
    url: baseURL(offset),
    reuseExistingServer: false,
  })),
});
