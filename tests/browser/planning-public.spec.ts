import { expect, test } from "@playwright/test";

test("ships the personal planning shell and keeps the synthetic assessment bank out of product", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("/en/my-learning/planning/exams/");
  await expect(page.locator("[data-pl-app]")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("[data-planning]")).not.toHaveAttribute(
    "data-bank",
    "available",
  );
  const form = page.locator("[data-pl-blueprint]");
  await form.locator("[name=title]").fill("Local attempt");
  await form.getByRole("button", { name: "Start assessment" }).click();
  await expect(page.locator("[data-pl-output]")).toContainText(
    /available|approved/iu,
  );
  expect(
    requests.every(
      (url) =>
        new URL(url).hostname === "127.0.0.1" &&
        !/\/(question-bank|grading-bank)\//u.test(url),
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 320, height: 800 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});
