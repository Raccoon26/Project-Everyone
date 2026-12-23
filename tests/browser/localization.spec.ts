import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { storageKey } from "../../packages/localization/src/preferences.ts";
import { languageRegistry } from "../../packages/localization/src/routes.ts";
import { readFileSync } from "node:fs";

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

test("CJK and RTL plus all registered languages preserve reflow, native controls and declared direction", async ({
  page,
  browserName,
}) => {
  for (const [locale, language] of Object.entries(languageRegistry)) {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/" + locale.toLowerCase() + "/settings/");
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.locator("html")).toHaveAttribute(
      "dir",
      language.direction,
    );
    await expect(page.locator("[name=displayLocale]")).toBeVisible();
    const sections = JSON.parse(
      readFileSync(
        new URL(
          `../../content/localization/sections/${locale}.json`,
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const beta = page.locator("[data-beta-panel]");
    await expect(beta).toHaveAttribute("lang", locale);
    await expect(
      beta.getByRole("heading", { name: sections.beta.title, exact: true }),
    ).toBeVisible();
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

test("Japanese and Arabic search and account dictionaries expose the interface language", async ({
  page,
}) => {
  await page.goto("/ja/login/");
  await expect(page.locator(".account-page")).toHaveAttribute("lang", "ja");
  await expect(page.locator("h1")).toHaveText("ログイン・アカウント作成");
  await page.goto("/ja/search/?library=1");
  await expect(page.locator("[data-library]")).toHaveAttribute("lang", "ja");
  await expect(
    page.locator("[data-library]").getByLabel("検索語"),
  ).toBeVisible();
  await page.goto("/ar/search/?library=1");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("[data-library]")).toHaveAttribute("lang", "ar");
  await expect(
    page
      .locator("[data-library]")
      .getByRole("button", { name: "البحث عن مواد" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(321);
  await page.goto("/ar/login/");
  await expect(page.locator(".account-page")).toHaveAttribute("lang", "ar");
  await expect(
    page
      .locator(".account-page")
      .getByRole("heading", { name: "تسجيل الدخول أو إنشاء حساب" }),
  ).toBeVisible();
});

for (const [locale, language] of Object.entries(languageRegistry)) {
  test(`localized materials search and personal learning screens reflow in ${locale}`, async ({
    page,
  }) => {
    const prefix = "/" + locale.toLowerCase();
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(prefix + "/search/?library=1");
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.locator("html")).toHaveAttribute(
      "dir",
      language.direction,
    );
    const search = page.locator("[data-library]");
    await expect(search).toHaveAttribute("lang", locale);
    await expect(search.locator("[name=sq]")).toBeVisible();
    await expect(
      search.getByRole("button", { name: /.+/ }).first(),
    ).toBeVisible();
    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width + 1);
    }
    await page.locator("[data-theme-picker]").selectOption("dark");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.setViewportSize({ width: 320, height: 800 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(321);
    await expect(search.locator("[name=sq]")).toBeVisible();
    await page.goto(prefix + "/login/");
    const account = page.locator(".account-page");
    await expect(account).toHaveAttribute("lang", locale);
    await expect(account.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(
      account.getByRole("heading", { level: 2 }).first(),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute(
      "dir",
      language.direction,
    );
    for (const theme of ["light", "dark"]) {
      await page.locator("[data-theme-picker]").selectOption(theme);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width + 1);
      }
    }

    const messages = JSON.parse(
      readFileSync(
        new URL(
          `../../content/localization/messages/${locale}.json`,
          import.meta.url,
        ),
        "utf8",
      ),
    );
    await page.setViewportSize({ width: 320, height: 850 });
    await page.goto(prefix + "/my-learning/review/cards/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      messages.rvCards,
    );
    const review = page.locator("[data-review]");
    const reviewCopy = JSON.parse(
      (await review.getAttribute("data-messages"))!,
    );
    for (const key of Object.keys(reviewCopy))
      expect(reviewCopy[key]).toBe(messages[key]);
    await page.locator("[data-card-editor] summary").click();
    await expect(
      page.getByLabel(messages.rvFront, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByLabel(messages.rvBack, { exact: true }),
    ).toBeVisible();
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(321);

    await page.goto(prefix + "/my-learning/review/evidence/");
    const evidence = page.getByRole("region", { name: messages.rvWeakness });
    await expect(evidence.getByRole("table")).toBeVisible();
    await evidence.focus();
    await expect(evidence).toBeFocused();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(321);

    await page.goto(prefix + "/my-learning/planning/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      messages.plHome,
    );
    const planning = page.locator("[data-planning]");
    const planningCopy = JSON.parse(
      (await planning.getAttribute("data-planning-labels"))!,
    );
    for (const key of Object.keys(planningCopy))
      expect(planningCopy[key]).toBe(messages[key]);
    await expect(
      planning.locator("[name=goalDescription]"),
    ).toHaveAccessibleName(messages.plGoalDescription);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(321);

    for (const [route, label] of [
      ["/knowledge/", "knMap"],
      ["/my-learning/pathways/", "knPath"],
    ]) {
      await page.goto(prefix + route);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        messages[label!],
      );
      await expect(
        page.getByText(messages.knIntro, { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText(messages.knEmpty, { exact: true }),
      ).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        language.direction,
      );
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(321);
    }
  });
}

test("Japanese preview covers primary learning, review, account, search and institution routes", async ({
  page,
}) => {
  const screens = [
    ["", "学習コース"],
    ["subjects/", "すべての分野"],
    ["courses/", "すべてのコース"],
    ["learn/", "教科書"],
    ["practice/", "問題演習"],
    ["my-learning/", "自分の学習"],
    ["my-learning/history/", "学習履歴"],
    ["my-learning/mistakes/", "間違いノート"],
    ["my-learning/review/", "復習センター"],
    ["my-learning/review/cards/", "暗記カード"],
    ["my-learning/planning/", "学習計画"],
    ["knowledge/", "概念の関係図"],
    ["login/", "ログイン・アカウント作成"],
    ["offline/", "オフライン学習"],
    ["search/", "検索"],
    ["laboratory/", "実習・実験"],
    ["curricula/", "教育課程を調べる"],
    ["exams/", "試験対策"],
    ["teachers/print/", "教材・試験用紙の作成"],
    ["my-learning/planning/exams/", "端末内の評価・試験"],
    ["settings/", "言語・地域の設定"],
  ];
  const external: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).hostname !== "127.0.0.1")
      external.push(request.url());
  });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [route, title] of screens) {
    await page.goto("/ja/" + route);
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    await expect(
      page.getByRole("heading", { name: title, level: 1, exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      route,
    ).toBeLessThanOrEqual(391);
  }
  expect(external).toEqual([]);
});
