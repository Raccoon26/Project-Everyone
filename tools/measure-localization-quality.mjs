import { chromium } from "@playwright/test";
import {
  createReviewServer,
  localePreviewRoot,
} from "./design-review-server.mjs";
import { readFileSync } from "node:fs";

const registry = JSON.parse(
  readFileSync(
    new URL("../content/localization/locales.json", import.meta.url),
    "utf8",
  ),
);
const routes = [
  "",
  "subjects/",
  "courses/",
  "learn/",
  "practice/",
  "my-learning/",
  "my-learning/history/",
  "my-learning/mistakes/",
  "my-learning/review/",
  "my-learning/review/cards/",
  "my-learning/planning/",
  "knowledge/",
  "login/",
  "offline/",
  "search/?library=1",
  "laboratory/",
  "curricula/",
  "exams/",
  "teachers/print/",
  "my-learning/planning/exams/",
  "settings/",
];
const server = createReviewServer(localePreviewRoot);
const origin = await new Promise((resolve) =>
  server.listen(0, "127.0.0.1", () =>
    resolve(`http://127.0.0.1:${server.address().port}`),
  ),
);
const browser = await chromium.launch();
const results = [];
const widths = [320, 768, 1440];
try {
  const queue = Object.entries(registry);
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      const page = await browser.newPage({
        viewport: { width: 320, height: 850 },
      });
      await page.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin
          ? route.continue()
          : route.abort(),
      );
      try {
        for (let item = queue.shift(); item; item = queue.shift()) {
          const [locale, metadata] = item;
          const failures = [];
          let checks = 0;
          for (const route of routes) {
            const response = await page.goto(
              `${origin}/${locale.toLowerCase()}/${route}`,
              { waitUntil: "load" },
            );
            if (response?.status() !== 200)
              failures.push({ route, status: response?.status() });
            const actual = await page.evaluate(() => ({
              lang: document.documentElement.lang,
              dir: document.documentElement.dir,
              heading: document.querySelector("h1")?.textContent?.trim(),
            }));
            if (
              actual.lang !== locale ||
              actual.dir !== metadata.direction ||
              !actual.heading
            )
              failures.push({ route, actual });
            for (const width of widths) {
              await page.setViewportSize({ width, height: 850 });
              const scroll = await page.evaluate(
                () => document.documentElement.scrollWidth,
              );
              checks++;
              if (scroll > width + 1) failures.push({ route, width, scroll });
            }
          }
          results.push({ locale, routes: routes.length, checks, failures });
        }
      } finally {
        await page.close();
      }
    }),
  );
  console.log(
    JSON.stringify(
      {
        browser: browser.version(),
        widths,
        routes,
        results: results.sort((a, b) => a.locale.localeCompare(b.locale)),
      },
      null,
      2,
    ),
  );
  if (results.some((x) => x.failures.length)) process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
