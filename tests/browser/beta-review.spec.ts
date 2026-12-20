import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("guest selects a discipline, solves a question and retains its result when changing language", async ({
  page,
}) => {
  await page.goto("/en/practice/");
  const form = page.locator("[data-bank-form]");
  await form.locator('[name="discipline"]').selectOption("discipline:01");
  await form.locator('[name="type"]').selectOption("choice");
  await form.locator('[name="level"]').selectOption("1");
  await form.locator('[name="count"]').fill("1");
  await form.locator('[name="seed"]').fill("314");
  await form.locator('button[type="submit"]').click();
  await expect(page.locator("[data-bank-heading]")).toContainText(
    "Two fractions",
  );
  await page.getByRole("radio", { name: "One third" }).check();
  await page.locator("[data-bank-review]").click();
  await page.locator("[data-bank-submit]").click();
  await expect(page.locator("[data-pg-practice-status]")).toHaveText(
    "Saved to this device.",
  );
  await page.goto("/en/my-learning/grades/");
  await expect(page.locator(".pg-list")).toContainText("0 /");
  await page.locator(".portal-language-menu > summary").click();
  await page.locator('[data-language-choice="ko"]').click();
  await expect(page).toHaveURL(/\/my-learning\/grades\/$/u);
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
  await expect(page.locator(".pg-list")).toContainText("0 /");
});

test("beta controls preserve English fallback in RTL, high contrast and dark review", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/ar/settings/");
  const panel = page.locator("[data-beta-panel]");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(panel).toHaveAttribute("lang", "en");
  await expect(
    panel.getByRole("heading", { name: "Beta participation and diagnostics" }),
  ).toBeVisible();
  for (const theme of ["dark", "contrast"]) {
    await page.evaluate(
      (value) => (document.documentElement.dataset.theme = value),
      theme,
    );
    expect(
      (await new AxeBuilder({ page }).include("[data-beta-panel]").analyze())
        .violations,
    ).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(321);
  }
});
