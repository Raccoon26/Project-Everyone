import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const goal = "/en/knowledge/?id=concept%3Aknowledge-level-9&rev=1";
const pathway =
  "/en/my-learning/pathways/?id=concept%3Aknowledge-level-9&rev=1";

test("opens the data-driven map, retains the node on locale change, and works without horizontal page overflow", async ({
  page,
}) => {
  await page.goto(goal);
  await expect(
    page.getByRole("heading", { name: "DEV12_SYNTHETIC Level 9", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Required prerequisites", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Text map", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("link", { name: "DEV12_SYNTHETIC Level 8", exact: true })
      .last(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Zoom in", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".kn-columns")).toHaveAttribute(
    "style",
    /font-size/,
  );
  for (const width of [
    320, 360, 390, 599, 600, 601, 768, 820, 849, 850, 851, 1024, 1280, 1440,
    1920,
  ]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await page.setViewportSize({ width: 390, height: 850 });
  await expect(
    page.getByRole("heading", { name: "Text map", exact: true }),
  ).toHaveCSS("color", "rgb(230, 237, 244)");
  await expect(page.locator(".kn-column strong").first()).toHaveCSS(
    "color",
    "rgb(230, 237, 244)",
  );
  expect(
    (
      await new AxeBuilder({ page })
        .include(".kn-detail")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.locator(".portal-language-menu summary").click();
  await page.locator("[data-language-choice='ko']").click();
  await expect(page).toHaveURL(
    /\/ko\/knowledge\/\?id=concept%3Aknowledge-level-9&rev=1/,
  );
  await page.goto(goal.replace("/en/", "/ar/"));
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(
    page.getByRole("heading", { name: "معارف مسبقة إلزامية", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "تكبير", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "DEV12_SYNTHETIC Level 9", exact: true }),
  ).toBeVisible();
});

test("builds alternate paths, saves a local path and adds its tasks to the planning calendar", async ({
  page,
}) => {
  await page.goto(pathway);
  const build = page.getByRole("button", {
    name: "Build learning path",
    exact: true,
  });
  await expect(build).toBeVisible();
  await build.click();
  await expect(
    page.getByRole("heading", { name: "Learning gaps and evidence" }),
  ).toBeVisible();
  await expect(page.locator(".kn-detail ol li").first()).toContainText(
    "DEV12_SYNTHETIC Level 0",
  );
  const before = await page.locator(".kn-detail ol").innerText();
  await page
    .getByRole("button", { name: "Try another registered prerequisite option" })
    .click();
  await expect(page.locator(".kn-detail ol")).not.toHaveText(before);
  await page.getByRole("button", { name: "Save pathway", exact: true }).click();
  const saved = page
    .locator("[data-kn-saved]")
    .getByRole("button", { name: "DEV12_SYNTHETIC Level 9", exact: true });
  await expect(saved).toBeVisible();
  await page.reload();
  await saved.click();
  await expect(
    page.getByRole("heading", { name: "Learning gaps and evidence" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Preview in study plan", exact: true })
    .click();
  await expect(
    page.getByRole("table", { name: "Preview in study plan" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add tasks to study plan" }).click();
  await page
    .getByRole("link", { name: "Existing study plan", exact: true })
    .click();
  await expect(
    page
      .getByRole("heading", { name: "DEV12_SYNTHETIC Level 9", exact: true })
      .first(),
  ).toBeVisible();
  const material = page.locator(
    '.pl-row a[href*="/concepts/knowledge-level-0/revisions/1/"]',
  );
  await expect(material).toBeVisible();
  await material.click();
  await expect(page).toHaveURL(/\/concepts\/knowledge-level-0\/revisions\/1\//);
});

test("detects corrupt graph data and recovers without leaving the review origin", async ({
  page,
  baseURL,
}) => {
  const external: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(baseURL!)) external.push(request.url());
  });
  await page.route("**/knowledge-data/part-*.json", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto(goal);
  await expect(
    page.getByRole("button", { name: "Retry", exact: true }),
  ).toBeVisible();
  await page.unroute("**/knowledge-data/part-*.json");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "DEV12_SYNTHETIC Level 9", exact: true }),
  ).toBeVisible();
  expect(external).toEqual([]);
  expect(
    (await page.request.get("/knowledge-data/manifest.json")).headers()[
      "cache-control"
    ],
  ).toBe("no-store");
});
