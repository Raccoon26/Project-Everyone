import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { readyOffline, reviewProxy } from "./offline-support.ts";

const path = "/en/teachers/print/";
const preview = "[data-print-document]";
async function addChapter(
  page: import("@playwright/test").Page,
  country: string,
) {
  await page
    .locator("[data-print-filters] [name=discipline]")
    .selectOption("discipline:01");
  await page
    .locator("[data-print-filters] [name=unit]")
    .fill(`unit:print-language-${country}@1`);
  await page.getByRole("button", { name: "Load materials" }).click();
  await page
    .locator("[data-print-matches]")
    .getByRole("button", { name: /^Add/u })
    .first()
    .click();
}

test("reorders exact textbook editions and restores an explicit local draft", async ({
  page,
}) => {
  await page.goto(path);
  for (const lang of ["ko", "ja", "en"]) await addChapter(page, lang);
  await page.getByRole("button", { name: /Move up · 表/u }).click();
  await page
    .getByRole("button", { name: "Save selection on this device" })
    .click();
  await expect(page.locator("[data-print-status]")).toContainText("saved");
  await page.reload();
  await page.getByRole("button", { name: "Restore selection" }).click();
  await expect(page.locator("[data-print-selected] li")).toHaveCount(3);
  await page.getByRole("button", { name: "Preview document" }).click();
  await expect(page.locator(preview)).toBeVisible();
  await expect(page.locator(".print-chapter h2").first()).toHaveAttribute(
    "lang",
    "ja",
  );
  await expect(page.locator(preview)).toContainText(
    "피자 한 판을 똑같이 네 조각",
  );
  await expect(page.locator(preview)).toContainText("unit:print-language-en@1");
  await expect(
    page.locator(preview).locator("form, [data-progress-action]"),
  ).toHaveCount(0);
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("[data-print-editor]")).toBeHidden();
  await expect(page.locator(preview)).toBeVisible();
});

test("builds seeded student and open-study answer copies separately", async ({
  page,
}) => {
  const feedback: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/grading-bank/")) feedback.push(request.url());
  });
  await page.goto(path + "?mode=exam");
  await expect(page.locator("[data-print-matches] li").first()).toBeVisible();
  await page.locator("[data-print-settings] [name=count]").fill("3");
  await page.getByRole("button", { name: /Select by seed/u }).click();
  await expect(page.locator("[data-print-selected] li")).toHaveCount(3);
  await page.locator("[data-print-selected] input").first().fill("2.25");
  await page
    .getByRole("checkbox", { name: "Blank name and student number lines" })
    .check();
  await page.getByRole("button", { name: "Preview document" }).click();
  await expect(page.locator(preview)).toContainText("Total points 4.25");
  await expect(page.locator(preview)).toContainText("Student number ___");
  expect(feedback).toEqual([]);
  await page
    .getByRole("button", { name: "Preview practice answer key" })
    .click();
  await expect(page.locator(preview)).toContainText(
    "Practice answer key · teacher copy",
  );
  await expect(page.locator(preview)).not.toContainText("Student number ___");
  await expect(page.locator(preview)).not.toContainText(
    /DEV07_(?:PRIVATE|RESTRICTED|ANSWER_ONLY)/u,
  );
});

test("keeps print controls readable in RTL, dark, narrow and enlarged views", async ({
  page,
}) => {
  await page.goto("/ar/teachers/print/");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  for (const width of [320, 736, 1920]) {
    await page.setViewportSize({ width, height: width === 736 ? 360 : 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 640, height: 800 });
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  await page.locator("[data-theme-picker]").selectOption("dark");
  await expect(page.locator("[data-print-studio]")).toHaveCSS(
    "color",
    "rgb(230, 237, 244)",
  );
  await page.locator("[name=mode]").focus();
  await page.keyboard.press("Tab");
  await expect(page.locator("[name=discipline]")).toBeFocused();
  expect(
    (
      await new AxeBuilder({ page })
        .include("[data-print-studio]")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
});

test("keeps a submission-only answer out of the print workflow", async ({
  page,
}) => {
  const answers: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/grading-bank/")) answers.push(request.url());
  });
  await page.goto(path + "?mode=exam");
  await page
    .locator("[data-print-matches] li")
    .filter({ hasText: "question:dev08-16@1" })
    .getByRole("button", { name: /^Add/u })
    .click();
  await page
    .getByRole("button", { name: "Preview practice answer key" })
    .click();
  await expect(page.locator(preview)).toContainText(
    "This item has no printable study answer",
  );
  expect(answers).toEqual([]);
});

test("composes a saved textbook without reaching the review server", async ({
  page,
  request,
  baseURL,
}) => {
  let offline = false;
  const proxy = await reviewProxy(baseURL!, (_req, response) => {
    if (!offline) return false;
    response.destroy();
    return true;
  });
  try {
    await readyOffline(page, proxy.origin + "/en/offline/");
    const index = await (await request.get("/offline-catalog.json")).json();
    for (const kind of ["print-index", "textbook"]) {
      const pack = index.packs.find(
        (row: { kind: string; path: string }) =>
          row.kind === kind &&
          (kind !== "textbook" ||
            row.path === "/en/courses/print-language-ja/textbook/"),
      );
      expect(pack).toBeTruthy();
      const card = page.locator(`[data-pack-id="${pack.id}"]`);
      await card.getByRole("button", { name: "Download", exact: true }).click();
      await expect(
        card.getByRole("link", { name: "Open saved material" }),
      ).toBeVisible({ timeout: 25000 });
    }
    offline = true;
    await page.goto(proxy.origin + path);
    await addChapter(page, "ja");
    await page.getByRole("button", { name: "Preview document" }).click();
    await expect(page.locator(preview)).toContainText(
      "表を使って変化を読み取ろう",
    );
  } finally {
    await proxy.close();
  }
});
