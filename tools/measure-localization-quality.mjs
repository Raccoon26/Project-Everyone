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
  "my-learning/review/decks/",
  "my-learning/review/calendar/",
  "my-learning/review/statistics/",
  "my-learning/review/evidence/",
  "my-learning/planning/",
  "my-learning/planning/today/",
  "my-learning/planning/calendar/",
  "my-learning/planning/diagnostic/",
  "my-learning/planning/session/",
  "my-learning/planning/results/",
  "knowledge/",
  "my-learning/pathways/",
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
const themes = ["light", "dark"];
const sections = {
  "login/": ".account-page",
  "offline/": "[data-offline-view]",
  "search/?library=1": "[data-library]",
  "curricula/": "[data-education]",
  "exams/": "[data-education]",
  "teachers/print/": "[data-print-studio]",
  "settings/": "[data-beta-panel]",
};
const expectedHeading = {
  "my-learning/mistakes/": "rvMistakes",
  "my-learning/review/": "rvCenter",
  "my-learning/review/cards/": "rvCards",
  "my-learning/review/decks/": "rvDecks",
  "my-learning/review/calendar/": "rvCalendar",
  "my-learning/review/statistics/": "rvStats",
  "my-learning/review/evidence/": "rvWeakness",
  "my-learning/planning/": "plHome",
  "my-learning/planning/today/": "plToday",
  "my-learning/planning/calendar/": "plCalendar",
  "my-learning/planning/diagnostic/": "plDiagnostics",
  "my-learning/planning/exams/": "plExams",
  "my-learning/planning/session/": "plSitting",
  "my-learning/planning/results/": "plResults",
  "knowledge/": "knMap",
  "my-learning/pathways/": "knPath",
};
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
          const messages = JSON.parse(
            readFileSync(
              new URL(
                `../content/localization/messages/${locale}.json`,
                import.meta.url,
              ),
              "utf8",
            ),
          );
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
            if (
              expectedHeading[route] &&
              actual.heading !== messages[expectedHeading[route]]
            )
              failures.push({
                route,
                expectedHeading: messages[expectedHeading[route]],
                actualHeading: actual.heading,
              });
            if (sections[route]) {
              const language = await page
                .locator(sections[route])
                .getAttribute("lang");
              if (language !== locale)
                failures.push({ route, sectionLanguage: language });
            }
            for (const theme of themes) {
              await page.locator("[data-theme-picker]").selectOption(theme);
              for (const width of widths) {
                await page.setViewportSize({ width, height: 850 });
                const layout = await page.evaluate(() => ({
                  scroll: document.documentElement.scrollWidth,
                  theme: document.documentElement.dataset.theme,
                  clippedControls: [
                    ...document.querySelectorAll("button, summary"),
                  ]
                    .filter((element) => {
                      const rect = element.getBoundingClientRect();
                      return (
                        rect.width > 0 &&
                        rect.height > 0 &&
                        element.clientWidth > 0 &&
                        element.scrollWidth > element.clientWidth + 2
                      );
                    })
                    .map(
                      (element) =>
                        element.textContent?.trim() ||
                        element.getAttribute("aria-label"),
                    ),
                }));
                checks++;
                if (
                  layout.scroll > width + 1 ||
                  layout.theme !== theme ||
                  layout.clippedControls.length
                )
                  failures.push({ route, width, ...layout });
              }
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
        themes,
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
