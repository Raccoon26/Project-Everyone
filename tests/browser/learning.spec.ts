import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const math = "/en/courses/reader-math/units/counting/";
const textbook = "/en/courses/reader-math/textbook/";
const proof = "/en/courses/reader-proof/units/finite-correspondence/";
const regional = "/en/courses/reader-region/units/reading-dates/";
const language = "/en/courses/reader-language/units/word-order/";
const long = "/en/courses/reader-new-field/units/classifying/";

test("changes exact textbook and unit title translations independently of the UI language", async ({
  page,
}) => {
  await page.goto(
    textbook +
      "?material-language=ja&material-translation=translation%3Adev22-fixture-reader-math-ja%401",
  );
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "数えることの基礎",
  );
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveAttribute(
    "data-material-revision",
    "translation:dev22-fixture-reader-math-ja@1",
  );
  await page.goto(
    math +
      "?material-language=ja&material-translation=translation%3Adev22-fixture-counting-ja%401",
  );
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "ものの数を数える",
  );
  await expect(page.locator("[data-reading]")).toHaveAttribute(
    "data-reader-content",
    /"revision":2/u,
  );
  await page.goto(
    math +
      "?material-language=ja&material-translation=translation%3Adev22-fixture-counting-ja%4099",
  );
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Counting objects",
  );
  await expect(page.locator("[data-record-language-status]")).toBeVisible();
});

test("reads textbook chapters, stable links, exact revisions and worked solutions", async ({
  page,
}) => {
  await page.goto(textbook);
  await expect(
    page.getByRole("heading", { level: 1, name: "Foundations of counting" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Read the first lesson" }).click();
  await expect(page).toHaveURL(/\/units\/patterns\/$/);
  const sidebar = page.locator(".lr-outline");
  const chapter = sidebar.locator(
    'summary[aria-label^="Sections · Chapter 1"]',
  );
  const section = sidebar.getByRole("link", { name: "Section 1 · Rows" });
  await expect(section).toBeVisible();
  await chapter.click();
  await expect(section).toBeHidden();
  await chapter.click();
  await section.click();
  await expect(sidebar.locator('[aria-current="page"]')).toHaveText(
    "Section 1 · Rows",
  );
  await page.getByRole("link", { name: /Next lesson/ }).click();
  await expect(page).toHaveURL(/\/units\/counting\/$/);
  await expect(sidebar.locator('[aria-current="page"]')).toHaveText(
    "Counting objects",
  );
  await page.locator("#reading-contents > summary").click();
  await page
    .locator("#reading-contents")
    .getByRole("link", { name: "Grouping and counting" })
    .click();
  await expect(page).toHaveURL(
    /#explanation-count-standard-2-en-grouping-and-counting$/,
  );
  await expect(
    page.locator("#answer-explanation-grid-walk-1 ol li"),
  ).toHaveCount(3);
  await expect(
    page.locator("#answer-explanation-grid-walk-alternate-1 ol li"),
  ).toHaveCount(2);
  expect(
    await page
      .locator("#explanation-count-standard-2 pre")
      .first()
      .textContent(),
  ).toBe("left = 2\nright = 1");
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(/\/units\/rows\/$/);
  await page.goto(math + "revisions/1/");
  await page.reload();
  await expect(page.getByText("Older revision", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Look at each arrangement.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("This revision requires relearning."),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "Revision 2", exact: true }).click();
  await expect(
    page.getByText("This revision requires relearning."),
  ).toBeVisible();
  await page.getByRole("link", { name: "Position", exact: true }).click();
  await expect(page).toHaveURL(/\/concepts\/position\/$/);
});

test("switches registered levels and uses original, approved, stale, pending and withdrawn language states", async ({
  page,
}) => {
  await page.goto(math);
  const level = page.locator("[data-reader-level]");
  await expect(level).toBeVisible();
  await page.evaluate(() =>
    document.addEventListener("project-everyone:learning-request", (event) => {
      document.documentElement.setAttribute(
        "data-learning-event",
        JSON.stringify((event as CustomEvent).detail),
      );
    }),
  );
  await level.selectOption("easy");
  await expect(
    page.getByRole("heading", { name: /Count each square once/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Grouping and counting" }),
  ).toBeHidden();
  await expect(page.locator("html")).toHaveAttribute(
    "data-learning-event",
    /unit:counting.*"revision":2.*"level":"easy"/,
  );
  await level.selectOption("expert");
  await expect(
    page.getByRole("heading", { name: /A one-to-one assignment/ }),
  ).toBeVisible();
  await level.selectOption("standard");
  const explanation = page.locator("[data-reader-explanation]");
  const word = page.locator("#explanation-count-standard-2");
  await page.locator("#reading-contents > summary").click();
  await explanation.selectOption("ko");
  await expect(word.locator("[data-reader-variant=ko]")).toBeVisible();
  await expect(
    page
      .locator("#reading-contents")
      .getByRole("link", { name: "묶어서 세기", exact: true }),
  ).toBeVisible();
  await page.locator("[data-reader-support]").selectOption("ar");
  const parallel = page.locator("[data-reader-parallel-toggle]");
  await parallel.check();
  await expect(word.locator("[data-reader-variant=ar]")).toHaveAttribute(
    "dir",
    "rtl",
  );
  await expect(word.locator("[data-reader-variant=ar]")).toBeVisible();
  await expect(word.locator("[data-reader-variant=en]")).toBeHidden();
  await page.locator("[data-reader-support]").selectOption("ko");
  await expect(page.locator("[data-reader-messages]")).toContainText(
    "No matching material",
  );
  await parallel.uncheck();
  for (const [locale, message] of [
    ["ja", "Only an older revision"],
    ["fr", "translation was withdrawn"],
    ["mi", "awaiting review"],
  ] as const) {
    await explanation.selectOption(locale);
    await expect(word.locator("[data-reader-variant-status]")).toContainText(
      message,
    );
    await expect(word.locator("[data-reader-variant=en]")).toBeVisible();
  }
  await page.goto("/ja/courses/reader-language/units/word-order/");
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await page.locator("[data-reader-explanation]").selectOption("ko");
  await expect(
    page.getByText("영어 예문에서 주어가 동사 앞에 옵니다."),
  ).toBeVisible();
  const glossary = page.locator("#glossary-total-1");
  await expect(glossary.locator("[lang=ko] dt")).toHaveText("총개수");
  await expect(glossary.locator("[lang=ko] dd")).toHaveText(
    "모든 묶음에서 센 물체의 수입니다.",
  );
  await expect(glossary.locator("[lang=en][data-reader-variant]")).toBeHidden();
});

test("prints lesson and attribution, preserves reading preferences and exposes offline status", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(math);
  const toolbar = page.locator("[data-reader-tools]");
  await expect(toolbar).toBeVisible();
  const article = page.locator("[data-reading]");
  const dimensions = () =>
    article.evaluate((element) => {
      const style = getComputedStyle(element);
      const fontSize = parseFloat(style.fontSize);
      return {
        fontSize,
        lineRatio: parseFloat(style.lineHeight) / fontSize,
        width: element.getBoundingClientRect().width,
      };
    });
  const defaults = await dimensions();
  await toolbar.getByText("Reading settings", { exact: true }).click();
  await toolbar.getByRole("checkbox", { name: "Focus reading" }).check();
  await expect(page.locator(".lr-outline")).toBeHidden();
  expect((await dimensions()).width).toBeGreaterThan(defaults.width);
  await toolbar.locator("select[data-reader-scale]").selectOption("large");
  await toolbar.locator("select[data-reader-width]").selectOption("narrow");
  await toolbar.locator("select[data-reader-spacing]").selectOption("relaxed");
  await page.locator("[data-theme-picker]").selectOption("dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("[data-reading]")).toHaveAttribute(
    "data-reader-scale",
    "large",
  );
  await expect(page.locator("[data-reading]")).toHaveAttribute(
    "data-reader-width",
    "narrow",
  );
  await expect(page.locator("[data-reading]")).toHaveAttribute(
    "data-reader-spacing",
    "relaxed",
  );
  const personalized = await dimensions();
  expect(personalized.fontSize).toBeGreaterThan(defaults.fontSize);
  expect(personalized.lineRatio).toBeGreaterThan(defaults.lineRatio);
  expect(personalized.width).toBeLessThan(defaults.width);
  await page.emulateMedia({ media: "print" });
  await expect(toolbar).toBeHidden();
  await expect(page.locator("[data-reader-print-level]")).toHaveText(
    "Standard explanation",
  );
  await expect(page.getByRole("table")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Sources and rights", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Synthetic review material/)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Revision information" }),
  ).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  await context.setOffline(true);
  await expect(page.locator("[data-reader-offline]")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Counting objects",
  );
  await context.setOffline(false);
  await expect(page.locator("[data-reader-offline]")).toBeHidden();
});

test("handles protected content, invalid paths, local-only resources and safe document blocks", async ({
  page,
  request,
  baseURL,
}) => {
  const external: string[] = [];
  page.on("request", (entry) => {
    if (new URL(entry.url()).origin !== baseURL) external.push(entry.url());
  });
  await page.goto(proof);
  await expect(
    page.getByRole("heading", { name: "A rigorous correspondence", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByText("Unsupported content", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.locator("main iframe")).toHaveCount(0);
  await page.goto(math);
  await expect(
    page.getByText("Three squares arranged in two groups", { exact: true }),
  ).toBeVisible();
  await expect(page.locator("main img")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(
    "FIXTURE_UNEXAMINED_PROMPT",
  );
  await page.goto(regional);
  await expect(page.getByText(/Expired · Review required/)).toBeVisible();
  await expect(page.getByText(/Its body is unavailable/)).toBeVisible();
  await expect(page.locator("main")).not.toContainText(
    "HIGH_RISK_SYNTHETIC_BODY_SHALL_NOT_RENDER",
  );
  await expect(page.locator("main time")).not.toHaveCount(0);
  await page.goto("/en/learn/recovery/withdrawn-proof-1/");
  await expect(
    page.getByText(/This material has been withdrawn/),
  ).toBeVisible();
  await expect(page.locator("main")).not.toContainText(
    "WITHDRAWN_BODY_SHALL_NOT_RENDER",
  );
  await page.getByRole("link", { name: "View the replacement" }).click();
  await expect(page).toHaveURL(/\/units\/counting\/revisions\/2\/$/);
  for (const url of [
    math + "revisions/99/",
    "/en/courses/reader-math/units/withdrawn-proof/",
    "/en/courses/reader-math/units/no-unit/",
    "/en/courses/missing/textbook/",
  ] as const) {
    const response = await request.get(url);
    expect(response.status()).toBe(404);
    expect(await response.text()).not.toContain(
      "WITHDRAWN_BODY_SHALL_NOT_RENDER",
    );
  }
  expect(external).toEqual([]);
});

test("keeps content readable without scripts and works with keyboard navigation", async ({
  browser,
  browserName,
  page,
  baseURL,
}) => {
  const noJs = await browser.newContext({ baseURL, javaScriptEnabled: false });
  try {
    const reading = await noJs.newPage();
    await reading.goto(math);
    await expect(reading.locator("[data-reader-tools]")).toBeHidden();
    await expect(reading.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(
      reading.getByRole("heading", { name: "Grouping and counting" }),
    ).toBeVisible();
    await reading.locator("#reading-contents > summary").click();
    await reading
      .locator("#reading-contents")
      .getByRole("link", { name: "Grouping and counting", exact: true })
      .click();
    await expect(reading).toHaveURL(
      /#explanation-count-standard-2-en-grouping-and-counting$/,
    );
  } finally {
    await noJs.close();
  }
  await page.goto(language);
  const skip = page.locator("a[href='#main-content']");
  if (browserName === "webkit") await skip.focus();
  else await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main-content$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Sentence pattern exercise" }),
  ).toBeVisible();
});

test("reflows at breakpoint boundaries, 200 percent text and RTL; checks scoped accessibility", async ({
  page,
}) => {
  await page.goto(long);
  await expect(
    page.getByRole("heading", { name: "Reading sample 64", exact: true }),
  ).toBeAttached();
  for (const width of [
    320, 360, 390, 599, 600, 601, 768, 820, 849, 850, 851, 1024, 1280, 1440,
    1920,
  ] as const) {
    await page.setViewportSize({ width, height: 780 });
    const sizes = await page.evaluate(() => ({
      window: innerWidth,
      document: document.documentElement.scrollWidth,
    }));
    expect(sizes.document, `root width at ${width}`).toBeLessThanOrEqual(
      sizes.window + 1,
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ar/courses/reader-math/units/counting/");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  const mobileContents = page.locator("[data-reader-outline]");
  await expect(mobileContents.locator("nav")).toBeHidden();
  await mobileContents.locator("summary").first().click();
  await expect(mobileContents.locator("nav")).toBeVisible();
  await expect(page.locator("[data-reader-variant=ar]")).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(391);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "";
  });
  await page.emulateMedia({ reducedMotion: "reduce", forcedColors: "active" });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.emulateMedia({ forcedColors: "none" });
  await page.goto(math);
  const findings = await new AxeBuilder({ page })
    .include(".lr-article")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    findings.violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map(({ target }) => target),
    })),
  ).toEqual([]);
});
