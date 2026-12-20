import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function start(page: Page, filters: Record<string, string>, count = "1") {
  for (const [name, value] of Object.entries(filters))
    await page.locator(`[data-bank-form] [name=${name}]`).selectOption(value);
  await page.locator("[data-bank-form] [name=count]").fill(count);
  await page.locator("[data-bank-form] [name=seed]").fill("314");
  await page.locator("[data-bank-form] button[type=submit]").click();
  await expect(page.locator("[data-bank-heading]")).toBeFocused();
}
async function submit(page: Page) {
  await page.locator("[data-bank-review]").click();
  await expect(page.locator("[data-bank-summary]")).toBeFocused();
  await page.locator("[data-bank-submit]").click();
  await expect(page.locator("[data-gr-results]")).toBeFocused();
}
async function result(page: Page, label: RegExp) {
  await page
    .locator("[data-gr-summary]")
    .getByRole("button", { name: label })
    .click();
  await expect(page.locator("[data-gr-detail] h3")).toBeFocused();
}

test("loads a requested hint, grades on submission, and lazy-loads exact feedback with media", async ({
  page,
}) => {
  const assets: string[] = [];
  page.on("request", (request) => assets.push(new URL(request.url()).pathname));
  const response = await page.goto("/en/practice/");
  expect(response?.headers()["cache-control"]).toBe("no-store");
  expect(response?.headers()["x-robots-tag"]).toBe("noindex");
  await start(page, { type: "choice", level: "1" });
  expect(assets.filter((path) => path.startsWith("/grading-bank/"))).toEqual(
    [],
  );
  await expect(page.locator("[data-bank-prompt] math")).toHaveCount(2);
  await page.getByRole("button", { name: "Show next hint" }).click();
  await expect(page.locator("[data-gr-hints]")).toContainText(
    "same denominator",
  );
  expect(assets.filter((path) => path.startsWith("/grading-bank/"))).toEqual([
    expect.stringMatching(/^\/grading-bank\/hints\/[1-9]\d*\.json$/u),
  ]);
  await page.getByRole("radio", { name: "One third" }).check();
  await submit(page);
  await expect(page.locator("[data-gr-summary]")).toContainText("Incorrect");
  expect(
    assets.filter((path) => path.startsWith("/grading-bank/models/")),
  ).toHaveLength(1);
  expect(
    assets.filter((path) => path.startsWith("/grading-bank/feedback/")),
  ).toHaveLength(0);
  await result(page, /Two fractions/u);
  await expect(page.locator("[data-gr-detail]")).toContainText(
    "Study assistance used",
  );
  await expect(page.locator("[data-gr-detail]")).toContainText("One third");
  await page
    .getByRole("button", { name: "View answer and explanation" })
    .click();
  await expect(page.locator("[data-gr-feedback]")).toContainText(
    "Three sixths is larger",
  );
  await expect(page.locator("[data-gr-feedback]")).toContainText(
    "larger denominators",
  );
  await expect(
    page.locator("[data-gr-feedback] [data-media-kind]"),
  ).toBeVisible();
  await expect(page.locator("[data-gr-feedback]")).toContainText(
    "Alternative approaches",
  );
  expect(await page.content()).not.toMatch(
    /DEV07_(?:PRIVATE|RESTRICTED|ANSWER_ONLY)/u,
  );
  await page.getByRole("button", { name: "Return to results" }).click();
  await expect(page.locator("[data-gr-results]")).toBeFocused();
});

test("selects the exact Japanese question, hint and feedback while retaining stable choice IDs", async ({
  page,
}) => {
  const traffic: string[] = [];
  page.on("request", (request) =>
    traffic.push(new URL(request.url()).pathname),
  );
  await page.goto(
    "/ja/practice/?item=question%3Adev08-1&revision=1&language=ja&translation=translation%3Adev22-fixture-fraction-ja%401",
  );
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.locator("[data-bank-heading]")).toHaveText(
    "二つの分数を比べる",
  );
  await expect(page.locator("[data-bank-prompt] math")).toHaveCount(2);
  expect(
    traffic.filter((path) => path.startsWith("/grading-bank/feedback/")).length,
  ).toBe(0);
  await page.locator("[data-gr-hint]").click();
  await expect(page.locator("[data-gr-hints] li").first()).toHaveAttribute(
    "lang",
    "ja",
  );
  await expect(page.locator("[data-gr-hints]")).toContainText("同じ分母");
  await page.getByRole("radio", { name: "2分の1" }).check();
  await page.locator("[data-gr-check]").click();
  const feedback = page.locator("[data-gr-feedback]");
  await expect(feedback).toHaveAttribute("lang", "ja");
  await expect(feedback).toHaveAttribute(
    "data-gr-translation",
    "translation:dev22-fixture-fraction-feedback-ja@1",
  );
  await expect(feedback).toContainText("6分の3のほうが大きくなります。");
  await expect(feedback.locator("math")).toHaveCount(1);
  await expect(page.locator("[data-gr-detail] h3")).toHaveText("正解");
  expect(
    traffic.filter((path) => path.startsWith("/grading-bank/feedback/")),
  ).toEqual([expect.stringMatching(/-ja\/$/u)]);
});

test("handles weighted partial answers and independently selects a regional policy", async ({
  page,
}) => {
  await page.goto("/en/practice/");
  await start(page, { type: "matrix" });
  await page.getByLabel("First cell").fill("4");
  await submit(page);
  await result(page, /Partially correct/u);
  await expect(page.locator("[data-gr-detail]")).toContainText(
    /2\.6667\s*\/\s*4/u,
  );
  await expect(page.locator("[data-gr-detail]")).toContainText(
    "Missing expected selection or entry",
  );
  await page.getByRole("button", { name: "New practice session" }).click();
  await start(page, { type: "multiple", level: "5" });
  await page
    .getByRole("checkbox", { name: "Three positions are recorded" })
    .check();
  await page
    .getByLabel("Evaluation policy")
    .selectOption({ label: "Synthetic Japanese policy (2026)" });
  await expect(
    page.getByRole("button", { name: "Check this answer" }),
  ).toBeHidden();
  await submit(page);
  await result(page, /Reading a distribution · Incorrect/u);
  await expect(page.locator("[data-gr-detail]")).toContainText(
    "grading-contract:dev08-jp-sample@1",
  );
});

test("checks converted units immediately and opens synthetic proof review without a score", async ({
  page,
}) => {
  await page.goto("/en/practice/");
  await start(page, { type: "numeric", level: "3" });
  await page.locator("[data-bank-fields] input").fill("14.4 km/h");
  await page.getByRole("button", { name: "Check this answer" }).click();
  await expect(page.locator("[data-gr-detail] h3")).toHaveText("Correct");
  await expect(page.locator("[data-gr-detail]")).toContainText("4 / 4");
  await expect(page.locator("[data-gr-feedback]")).toContainText(
    "Divide by 6 seconds",
  );
  await submit(page);
  await expect(page.locator("[data-gr-summary]")).not.toContainText("4 / 4");
  await page.getByRole("button", { name: "New practice session" }).click();
  await start(page, { type: "proof", level: "" });
  await page
    .locator("[data-bank-fields] textarea")
    .fill("Suppose there is a common element.");
  await page.getByRole("button", { name: "Study solution or rubric" }).click();
  await expect(page.locator("[data-gr-feedback]")).toContainText(
    "Self-review criteria",
  );
  await expect(page.locator("[data-gr-feedback]")).toContainText(
    "Explain the contradiction",
  );
  await submit(page);
  await result(page, /Self-review or human review required/u);
  await expect(page.locator("[data-gr-detail]")).not.toContainText("0 / 4");
});

test("rejects corrupted answer assets and recovers from a failed feedback request", async ({
  page,
}) => {
  await page.goto("/en/practice/");
  await page.route("**/grading-bank/models/*.json", async (route) => {
    const reply = await route.fetch();
    const body = await reply.text();
    await route.fulfill({
      response: reply,
      body: body.replace('"half"', '"hAlf"'),
    });
  });
  await start(page, { type: "choice", level: "1" });
  await page.getByRole("radio", { name: "One half" }).check();
  await submit(page);
  await result(page, /unavailable/u);
  await expect(
    page.getByRole("button", { name: "View answer and explanation" }),
  ).toBeHidden();
  await page.unroute("**/grading-bank/models/*.json");
  await page.getByRole("button", { name: "New practice session" }).click();
  await start(page, { type: "choice", level: "1" });
  await page.getByRole("radio", { name: "One half" }).check();
  await submit(page);
  await result(page, /Two fractions/u);
  await page.route("**/grading-bank/feedback/**", (route) =>
    route.abort("failed"),
  );
  await page
    .getByRole("button", { name: "View answer and explanation" })
    .click();
  await expect(
    page.getByRole("button", { name: "Retry feedback" }),
  ).toBeEnabled();
  await page.unroute("**/grading-bank/feedback/**");
  await page.getByRole("button", { name: "Retry feedback" }).click();
  await expect(page.locator("[data-gr-feedback]")).toContainText(
    "Three sixths is larger",
  );
});

test("preserves RTL, text enlargement, responsive layout, keyboard focus, and review accessibility", async ({
  page,
}) => {
  await page.goto("/ar/practice/");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await start(page, { type: "choice", level: "1", locale: "ko" });
  await expect(page.locator("[data-bank-heading]")).toHaveAttribute(
    "lang",
    "ko",
  );
  await page.locator("[data-bank-fields] input").first().focus();
  await page.keyboard.press("Space");
  await expect(page.locator("[data-bank-fields] input").first()).toBeChecked();
  const review = page.locator("[data-bank-review]");
  await review.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-bank-summary]")).toBeFocused();
  await page.locator("[data-bank-submit]").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-gr-results]")).toBeFocused();
  await result(page, /Two fractions/u);
  const widths = [
    320, 360, 390, 599, 600, 601, 768, 820, 849, 850, 851, 1024, 1280, 1440,
    1920,
  ];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 780 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 390, height: 780 });
  await page.addStyleTag({ content: "html{font-size:200%}" });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.addStyleTag({ content: "html{font-size:100%}" });
  await page.emulateMedia({
    colorScheme: "dark",
    reducedMotion: "reduce",
  });
  await page
    .getByRole("button", { name: "View answer and explanation" })
    .click();
  await expect(page.locator("[data-gr-feedback]")).toHaveAttribute(
    "dir",
    "ltr",
  );
  await expect(page.locator('[data-gr-content="steps"] p').first()).toHaveCSS(
    "color",
    "rgb(230, 237, 244)",
  );
  await expect(
    page.getByText("Synthetic attribution", { exact: true }).first(),
  ).toHaveCSS("color", "rgb(230, 237, 244)");
  const results = await new AxeBuilder({ page })
    .include("[data-question-practice]")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
  await page.emulateMedia({ forcedColors: "active" });
  await expect(page.locator("[data-gr-feedback]")).toBeVisible();
  await expect(page.locator("[data-gr-detail]")).toBeInViewport();
});

test("isolates product assets, shows the no-script fallback, and reports an offline grading failure", async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const product = new URL(baseURL!);
  product.port = String(Number(product.port) - 5);
  for (const path of [
    "/grading-bank/models/1.json",
    "/grading-bank/hints/1.json",
    "/grading-bank/feedback/1/",
  ]) {
    expect(
      (await request.get(new URL(path, product).toString())).status(),
    ).toBe(404);
  }
  expect((await request.get("/grading-bank/models/99999.json")).status()).toBe(
    404,
  );
  const noScript = await browser.newContext({
    javaScriptEnabled: false,
    baseURL,
  });
  try {
    const disabled = await noScript.newPage();
    await disabled.goto("/en/practice/");
    await expect(
      disabled.locator("[data-question-practice] noscript p"),
    ).toBeVisible();
  } finally {
    await noScript.close();
  }
  await page.goto("/en/practice/");
  await start(page, { type: "choice", level: "1" });
  await page.getByRole("radio", { name: "One half" }).check();
  await page.context().setOffline(true);
  try {
    await submit(page);
    await expect(page.locator("[data-gr-summary]")).toContainText(
      "unavailable",
    );
  } finally {
    await page.context().setOffline(false);
  }
});

test("evaluates an exact generated replay and reports an unsupported symbolic response", async ({
  page,
}) => {
  await page.goto("/en/practice/");
  await start(page, { type: "numeric", mode: "generated", level: "1" });
  const prompt = await page.locator("[data-bank-prompt]").innerText();
  const parts = /Add (\d+)\/(\d+) and (\d+)\/(\d+)/u.exec(prompt);
  expect(parts).not.toBeNull();
  const [a, b, c, d] = parts!.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
  ];
  const n = a * d + c * b;
  const k = b * d;
  let divisor = Math.min(n, k);
  while (n % divisor || k % divisor) divisor--;
  await page
    .locator("[data-bank-fields] input")
    .fill(n / divisor + "/" + k / divisor);
  await submit(page);
  await result(page, /fraction sum · Correct/u);
  await page
    .getByRole("button", { name: "View answer and explanation" })
    .click();
  await expect(page.locator("[data-gr-detail]")).toContainText(
    "common denominator",
  );
  await page.getByRole("button", { name: "New practice session" }).click();
  await start(page, { type: "symbolic", mode: "fixed", level: "" });
  await page.locator("[data-bank-fields] input").fill("2q*q/q");
  await submit(page);
  await result(page, /Outside the supported evaluation range/u);
  await expect(page.locator("[data-gr-detail]")).not.toContainText("0 / 4");
});
