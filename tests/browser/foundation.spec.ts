import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("static HTML supports keyboard navigation with JavaScript disabled", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    const response = await page.goto(
      new URL("/foundation-check/", test.info().project.use.baseURL!).href,
    );
    expect(response?.ok()).toBe(true);
    await expect(
      page.getByRole("heading", { name: "Project Everyone" }),
    ).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "검증 범위" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#scope$/);
  } finally {
    await context.close();
  }
});

for (const width of [390, 820, 1440]) {
  test(`foundation layout and axe checks at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/foundation-check/");
    const overflow = await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollWidth > root.clientWidth;
    });
    expect(overflow).toBe(false);
    const report = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(report.violations).toEqual([]);
  });
}
