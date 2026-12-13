import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { storageKey } from "../../packages/localization/src/preferences.ts";

test("first visit uses one local country lookup and preserves a manual choice through country changes", async ({
  page,
  context,
  browser,
}) => {
  let calls = 0;
  let country = "JP";
  await context.route("**/api/locale-bootstrap", (route) => {
    calls++;
    return route.fulfill({ json: { country } });
  });
  await page.goto("/courses/calculus-1/?q=math#main-content");
  await expect(page).toHaveURL(
    /\/ja\/courses\/calculus-1\/\?q=math#main-content$/,
  );
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.locator("h1")).toHaveAttribute("lang", "ko");
  expect(calls).toBe(1);
  await page.locator(".portal-language-menu summary").click();
  await page.locator('[data-language-choice="ko"]').click();
  await expect(page).toHaveURL(
    /\/ko\/courses\/calculus-1\/\?q=math#main-content$/,
  );
  country = "TW";
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
  const reopened = await context.newPage();
  await reopened.goto("/");
  await expect(reopened.locator("html")).toHaveAttribute("lang", "ko");
  expect(calls).toBe(1);
  const restarted = await browser.newContext({
    locale: "ja-JP",
    baseURL: new URL(page.url()).origin,
    storageState: await context.storageState(),
  });
  await restarted.route("**/api/locale-bootstrap", (route) => {
    calls++;
    return route.fulfill({ json: { country: "US" } });
  });
  const restored = await restarted.newPage();
  await restored.goto("/");
  await expect(restored.locator("html")).toHaveAttribute("lang", "ko");
  await expect
    .poll(() =>
      restored.evaluate(
        () => performance.getEntriesByName("portal-language-resolved").length,
      ),
    )
    .toBe(1);
  await restarted.close();
  await page.goto("/zh-hans/courses/?q=math");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hans");
  expect(
    await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!).manual.displayLocale,
      storageKey,
    ),
  ).toBe("ko");
  expect(calls).toBe(1);
});

test("settings keep country, new language roles and automatic opt-out independent", async ({
  page,
  context,
}) => {
  let calls = 0;
  await context.route("**/api/locale-bootstrap", (route) => {
    calls++;
    return route.fulfill({ json: { country: "CN" } });
  });
  await page.goto("/en/settings/");
  const byName = (key: string) => page.locator("[name=" + key + "]");
  await byName("explanationLocale").selectOption("ja");
  await byName("targetLocale").selectOption("en");
  await byName("supportLocale").selectOption("ko");
  await byName("country").selectOption("JP");
  await byName("subdivision").selectOption("JP-13");
  await expect(byName("curriculumId")).toBeDisabled();
  await byName("displayLocale").selectOption("ko");
  await expect(page).toHaveURL(/\/ko\/settings\/$/);
  await expect(byName("country")).toHaveValue("JP");
  await expect(byName("subdivision")).toHaveValue("JP-13");
  await expect(byName("explanationLocale")).toHaveValue("ja");
  await page.reload();
  await byName("country").selectOption("DE");
  await expect(byName("subdivision")).toHaveValue("");
  await expect(byName("targetLocale")).toHaveValue("en");
  await expect(byName("supportLocale")).toHaveValue("ko");
  await expect(page.locator("[data-preference-status]")).toContainText("국가");
  await byName("autoEnabled").uncheck();
  await page.locator("[data-reset-automatic]").click();
  expect(
    await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!).autoEnabled,
      storageKey,
    ),
  ).toBe(false);
  await page.goto("/");
  expect(calls).toBe(0);
});

test("network failure falls back once and locale-specific 404 retains its language", async ({
  page,
}) => {
  let calls = 0;
  await page.route("**/api/locale-bootstrap", (route) => {
    calls++;
    return route.fulfill({ status: 500, json: { country: "JP" } });
  });
  await page.goto("/subjects/");
  await expect.poll(() => calls).toBe(1);
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
  await expect
    .poll(() =>
      page.evaluate(
        (key) =>
          JSON.parse(localStorage.getItem(key) ?? "{}").automatic?.source,
        storageKey,
      ),
    )
    .toBe("browser");
  await page.reload();
  expect(calls).toBe(1);
  const response = await page.goto("/en/does-not-exist/");
  expect(response?.status()).toBe(404);
  await expect(page.locator("h1")).toHaveText("Page not found");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  expect(calls).toBe(1);
});

test("CJK and RTL pages preserve reflow, native controls and declared language", async ({
  page,
  browserName,
}) => {
  const locales = [
    "ko",
    "ja",
    "en",
    "zh-Hans",
    "zh-Hant",
    "ar",
    "he",
    "fa",
    "ur",
    "de",
    "hi",
    "th",
  ];
  for (const locale of locales) {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/" + locale.toLowerCase() + "/settings/");
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.locator("html")).toHaveAttribute(
      "dir",
      ["ar", "he", "fa", "ur"].includes(locale) ? "rtl" : "ltr",
    );
    await expect(page.locator("[name=displayLocale]")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(321);
  }
  await page.goto("/ar/search/?q=calculus");
  for (const width of [
    320, 360, 390, 599, 600, 601, 768, 820, 849, 850, 851, 1024, 1280, 1440,
    1920,
  ]) {
    await page.setViewportSize({ width, height: 860 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(391);
  await page.goto("/en/settings/");
  const skip = page.locator(".ds-skip");
  if (browserName === "webkit") await skip.focus();
  else await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
  await page.locator("[data-theme-picker]").selectOption("contrast");
  const scan = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(scan.violations).toEqual([]);
});

test("English search keeps URL and original language attributes for results", async ({
  page,
}) => {
  let count = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/locale-bootstrap")) count++;
  });
  await page.goto("/en/search/?q=calculus");
  const result = page
    .locator("[data-catalog-results] [data-entry-link]")
    .first();
  await expect(result).toHaveAttribute("href", "/en/courses/calculus-1/");
  await expect(result).toHaveAttribute("lang", "ko");
  await result.click();
  await expect(page).toHaveURL(/\/en\/courses\/calculus-1\/$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/en\/search\/\?q=calculus$/);
  expect(count).toBe(0);
});

test("cross-tab edits update the legacy view without overriding an explicit language URL", async ({
  page,
  context,
}) => {
  await context.route("**/api/locale-bootstrap", (route) =>
    route.fulfill({ json: { country: null } }),
  );
  await page.goto("/");
  await expect
    .poll(() =>
      page.evaluate(
        () => performance.getEntriesByName("portal-language-resolved").length,
      ),
    )
    .toBe(1);
  const second = await context.newPage();
  await second.goto("/ja/settings/");
  await second.locator("[name=country]").selectOption("JP");
  await expect(page.locator("[data-current-region]")).not.toHaveText(
    "국제 공통",
  );
  await second.locator("[name=displayLocale]").selectOption("en");
  await expect(page).toHaveURL(/\/en\/$/);
  await expect(second).toHaveURL(/\/en\/settings\/$/);
  const third = await context.newPage();
  await third.goto("/zh-hant/");
  await second.locator("[name=displayLocale]").selectOption("ko");
  await expect(third.locator("html")).toHaveAttribute("lang", "zh-Hant");
  await expect(third).toHaveURL(/\/zh-hant\/$/);
});
