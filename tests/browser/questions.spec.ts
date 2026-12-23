import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import type {
  BankCatalog,
  IndexPage,
  Locator,
} from "../../packages/assessment-engine/src/contracts.ts";
import { selectQuestions } from "../../packages/assessment-engine/src/session.ts";

async function practice(page: Page) {
  await page.goto("/en/practice/");
  await expect(
    page.getByRole("button", { name: "Start practice" }),
  ).toBeVisible();
}
async function choose(page: Page, name: string, value: string) {
  await page.locator(`[data-bank-form] [name=${name}]`).selectOption(value);
}
async function start(page: Page, count = "1") {
  const arabic = (await page.locator("html").getAttribute("lang")) === "ar";
  await page
    .getByLabel(arabic ? "عدد الأسئلة المطلوب اختيارها" : "Questions to select")
    .fill(count);
  await page
    .getByRole("button", { name: arabic ? "بدء التدريب" : "Start practice" })
    .click();
  await expect(page.locator("[data-bank-heading]")).toBeFocused();
}

test("keeps a large bank page control bounded and resets it on discipline changes", async ({
  page,
}) => {
  await page.route("**/question-bank/catalog.json", async (route) => {
    const response = await route.fetch();
    const catalog = (await response.json()) as BankCatalog;
    catalog.indices.all!.pages = 31_250;
    await route.fulfill({ response, json: catalog });
  });
  await practice(page);
  const number = page.locator('[data-bank-form] [name="page"]');
  await expect(number).toHaveAttribute("type", "number");
  await expect(number).toHaveAttribute("max", "31250");
  await expect(number.locator("option")).toHaveCount(0);
  await number.fill("0");
  await number.press("Tab");
  await expect(number).toHaveValue("1");
  await choose(page, "discipline", "discipline:01");
  await expect(number).toHaveValue("1");
  await expect(number).not.toHaveAttribute("max", "31250");
  await expect(
    page.getByRole("button", { name: "Start practice" }),
  ).toBeEnabled();
});

test("selects a bank question, lazily renders MathML and records an answer through confirmation", async ({
  page,
}) => {
  const assets: string[] = [];
  page.on("request", (request) => assets.push(new URL(request.url()).pathname));
  const response = await page.goto("/en/practice/?unit=unit%3Acounting");
  expect(response?.headers()["cache-control"]).toBe("no-store");
  expect(response?.headers()["x-robots-tag"]).toBe("noindex");
  await expect(page.locator("[name=unit]")).toHaveValue("unit:counting");
  expect(
    assets.filter((path) => path.startsWith("/question-bank/items/")),
  ).toHaveLength(0);
  await start(page, "2");
  await expect(page.locator("[data-bank-prompt] math")).toHaveCount(2);
  await expect(page.locator("[data-bank-status]")).toContainText(
    "Selected 1 of 2",
  );
  await expect(page.locator("[data-bank-response]")).toHaveText("Unanswered");
  await page.getByRole("radio", { name: "One half" }).check();
  await expect(page.locator("[data-bank-response]")).toHaveText("Answered");
  await page.getByRole("button", { name: "Review before submitting" }).click();
  await expect(page.locator("[data-bank-summary]")).toHaveText(
    "Answered 1 of 1 questions.",
  );
  await page.getByRole("button", { name: "Confirm submission" }).click();
  await expect(page.locator("[data-bank-status]")).toContainText(
    "Grading is unavailable",
  );
  await expect(page.getByRole("radio", { name: "One half" })).toBeDisabled();
  expect(
    assets.filter((path) => path.startsWith("/question-bank/items/")),
  ).toHaveLength(1);
  expect(await page.content()).not.toMatch(
    /DEV07_(?:PRIVATE|ANSWER_ONLY|RESTRICTED)/u,
  );
});

test("keeps generated practice deterministic across browser and Node selections", async ({
  page,
  request,
}) => {
  await practice(page);
  const catalog = (await (
    await request.get("/question-bank/catalog.json")
  ).json()) as BankCatalog;
  const pointers = (await (
    await request.get(catalog.indices.all!.directories[0]!.path)
  ).json()) as Locator[];
  const bank = (await (
    await request.get(pointers[0]!.path)
  ).json()) as IndexPage;
  const seed = 4108;
  const expected = await selectQuestions(bank.fixed, bank.rules, {
    seed,
    mode: "generated",
    count: 3,
    shuffle: false,
  });
  await choose(page, "mode", "generated");
  await page.getByLabel("Reproduction seed").fill(String(seed));
  await start(page, "3");
  for (const [index, instance] of expected.results.entries()) {
    expect(instance.kind).toBe("generated");
    if (instance.kind !== "generated")
      throw new Error("Expected a generated question");
    await expect(page.locator("[data-bank-prompt]")).toContainText(
      instance.prompt.prompt,
    );
    if (index + 1 < expected.results.length)
      await page.getByRole("button", { name: "Next page" }).click();
  }
  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(page.locator("[data-bank-progress]")).toHaveText("2 of 3");
});

test("supports structured and multiple inputs, retains drafts, and isolates regional filters", async ({
  page,
}) => {
  await practice(page);
  await choose(page, "type", "multiple");
  await start(page, "2");
  const first = page.locator("[data-bank-fields] input").first();
  await first.check();
  await page.locator("[data-bank-fields] input").nth(1).check();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.locator("[data-bank-progress]")).toHaveText("2 of 2");
  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(first).toBeChecked();
  await page.getByRole("button", { name: "Start new practice" }).click();
  await choose(page, "type", "matrix");
  await start(page);
  await page.getByLabel("First cell").fill("4");
  await expect(page.locator("[data-bank-response]")).toHaveText(
    "Incomplete response",
  );
  await page.getByLabel("Second cell").fill("7");
  await expect(page.locator("[data-bank-response]")).toHaveText("Answered");
  await page.getByRole("button", { name: "Start new practice" }).click();
  await choose(page, "type", "");
  await choose(page, "country", "JP");
  await choose(page, "subdivision", "JP-13");
  await choose(page, "curriculum", "curriculum:dev07-regional");
  await choose(page, "exam", "exam-framework:dev07-regional");
  await start(page);
  await expect(page.locator("[data-bank-heading]")).toHaveText(
    "Fictional charter interpretation",
  );
});

test("exercises input controls in all registered disciplines and the additional field", async ({
  page,
  request,
}) => {
  await practice(page);
  const catalog = (await (
    await request.get("/question-bank/catalog.json")
  ).json()) as BankCatalog;
  expect(catalog.disciplines).toHaveLength(23);
  for (const discipline of catalog.disciplines) {
    await choose(page, "discipline", discipline.id);
    await expect(
      page.getByRole("button", { name: "Start practice" }),
    ).toBeEnabled();
    await start(page);
    await expect(
      page.locator("[data-bank-fields] :is(input,textarea,select)").first(),
    ).toBeEnabled();
    await page.getByRole("button", { name: "Start new practice" }).click();
  }
});

test("renders a translated question and audio alternative and survives narrow RTL and high contrast", async ({
  page,
}) => {
  await practice(page);
  await choose(page, "locale", "ko");
  await start(page);
  await expect(page.locator("[data-bank-heading]")).toHaveText("두 분수 비교");
  await expect(page.getByRole("radio", { name: "2분의 1" })).toBeEnabled();
  await page.goto("/ar/practice/");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await choose(page, "unit", "unit:dev07-question-10");
  await start(page);
  await expect(page.locator("[data-bank-progress]")).toHaveCSS(
    "direction",
    "rtl",
  );
  await expect(page.locator("audio")).toHaveAttribute("preload", "none");
  const audio = page.locator("audio");
  await expect(audio).toHaveAttribute("preload", "none");
  await page.locator("[data-media-audio] select").selectOption("0.75");
  await page.evaluate(() => {
    const control = document.createElement("button");
    control.textContent = "Play sample for test";
    control.onclick = () => {
      void document.querySelector("audio")!.play();
    };
    document.querySelector("[data-bank-prompt]")!.append(control);
  });
  await page.getByRole("button", { name: "Play sample for test" }).click();
  await expect
    .poll(
      () => audio.evaluate((element: HTMLAudioElement) => element.currentTime),
      {
        timeout: 12_000,
      },
    )
    .toBeGreaterThan(0);
  await audio.evaluate((element: HTMLAudioElement) => element.pause());
  await page
    .getByRole("button", { name: "Play sample for test" })
    .evaluate((button) => button.remove());

  await expect(page.locator(".lr-transcript")).toContainText(
    "synthesized steady tone",
  );
  for (const width of [
    320, 390, 599, 600, 601, 768, 849, 850, 851, 1024, 1280, 1920,
  ]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 390, height: 800 });
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  expect(
    (
      await new AxeBuilder({ page })
        .include("[data-question-practice]")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
});

test("refuses changed question bytes in the browser", async ({ page }) => {
  await practice(page);
  await page.route("**/question-bank/items/**", async (route) => {
    const source = await route.fetch();
    await route.fulfill({
      response: source,
      body: (await source.text()).replace(
        "data-bank-fragment",
        "data-bad-fragment",
      ),
    });
  });
  await page.getByRole("button", { name: "Start practice" }).click();
  await expect(page.locator("[data-bank-status]")).toContainText(
    "could not be loaded",
  );
  await expect(page.locator("[data-bank-fields] input")).toHaveCount(0);
});
