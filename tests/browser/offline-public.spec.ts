import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { readyOffline } from "./offline-support.ts";

test("installs the scoped shell on demand, preserves notes, and keeps account requests outside it", async ({
  page,
  context,
  request,
}) => {
  const traffic: string[] = [];
  page.on("request", (value) => traffic.push(value.url()));
  const manifest = await request.get("/app.webmanifest");
  expect(manifest.headers()["content-type"]).toContain("manifest+json");
  expect(await manifest.json()).toMatchObject({
    start_url: "/offline/",
    display: "standalone",
    scope: "/",
  });
  await page.goto("/en/");
  expect(
    await page.evaluate(
      async () => (await navigator.serviceWorker.getRegistrations()).length,
    ),
  ).toBe(0);
  await readyOffline(page);
  await expect(
    page.getByText("No approved materials are available to download."),
  ).toBeVisible();
  await expect(page.locator("[data-offline-install-help]")).toContainText(
    "browser",
  );
  const inventory = await page.evaluate(async () => {
    const names = await caches.keys();
    return (
      await Promise.all(
        names.map(async (name) =>
          (await (await caches.open(name)).keys()).map(
            (key) => new URL(key.url).pathname,
          ),
        ),
      )
    ).flat();
  });
  expect(inventory).toContain("/en/my-learning/notes/");
  expect(
    inventory.some((entry) =>
      /\/(api|account|login|admin|grading-bank|offline-packs)\//u.test(entry),
    ),
  ).toBe(false);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("[data-offline-network]")).toContainText(
    "Offline.",
  );
  await page.goto("/ko/offline/");
  await expect(
    page.getByRole("heading", { name: "오프라인 학습", exact: true }),
  ).toBeVisible();
  await page.goto("/en/my-learning/notes/");
  await expect(page.locator("[data-pg-editor] > summary")).toBeVisible();
  await page.locator("[data-pg-editor] > summary").click();
  await page.getByLabel("Title", { exact: true }).fill("Offline continuity");
  await page.getByLabel("Note text").fill("Stored without a network");
  await expect(page.locator(".pg-list")).toContainText(
    "Stored without a network",
  );
  await page.reload();
  await expect(page.locator(".pg-list")).toContainText(
    "Stored without a network",
  );
  expect(
    await page.evaluate(() =>
      fetch("/api/account/session").then(
        () => true,
        () => false,
      ),
    ),
  ).toBe(false);
  expect(traffic.every((url) => new URL(url).hostname === "127.0.0.1")).toBe(
    true,
  );
  await context.setOffline(false);
  await readyOffline(page);
});

test("reflows the offline controls and exposes a keyboard path and accessible labels", async ({
  page,
  browserName,
}) => {
  await readyOffline(page);
  const skip = page.getByRole("link", { name: "Skip to main content" });
  if (browserName === "webkit") await skip.focus();
  else await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await skip.press("Enter");
  await expect(page).toHaveURL(/#main-content$/u);
  await page.addStyleTag({ content: "html { font-size: 200% }" });
  for (const width of [
    320, 360, 390, 599, 600, 601, 768, 820, 849, 850, 851, 1024, 1280, 1440,
    1920,
  ]) {
    await page.setViewportSize({ width, height: width === 600 ? 320 : 720 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 720 });
  await page.emulateMedia({ colorScheme: "dark" });
  expect(
    await page.evaluate(
      () => matchMedia("(prefers-color-scheme: dark)").matches,
    ),
  ).toBe(true);
  const axe = await new AxeBuilder({ page })
    .include("[data-offline-view]")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations).toEqual([]);
  if (browserName !== "webkit") {
    await page.emulateMedia({ forcedColors: "active" });
    expect(
      await page.evaluate(() => matchMedia("(forced-colors: active)").matches),
    ).toBe(true);
  }
});
