import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readyOffline, reviewProxy } from "./offline-support.ts";

const math = "/en/laboratory/lab-quadratic/2/";
const orbit = "/en/laboratory/lab-orbit/1/";

test("indexes exact experiment revisions across the synthetic field catalogue", async ({
  page,
}) => {
  await page.goto("/en/laboratory/");
  await expect(page.locator("[data-lab-index] li")).toHaveCount(23);
  await expect(
    page.getByRole("link", { name: "Classifying material traces" }),
  ).toBeVisible();
  await page.goto(
    "/en/search/?library=1&s-kind=experiment&s-visualization=3D&s-level=6&s-offline=available",
  );
  const result = page.getByRole("link", { name: "Inclined circular orbit" });
  await expect(result).toHaveAttribute("href", orbit);
  await result.click();
  await expect(
    page.getByRole("heading", { name: "Inclined circular orbit" }),
  ).toBeVisible();
  await page.goto(
    "/en/search/?library=1&s-kind=experiment&s-curriculum=curriculum%3Alab-graph%401&s-revision=2",
  );
  await expect(
    page.getByRole("link", { name: "Quadratic graph" }),
  ).toHaveAttribute("href", math);
});

test("compares graph observations and saves exact local notes and bookmarks", async ({
  page,
}) => {
  await page.goto("/en/my-learning/planning/");
  const plan = page.locator("[data-pl-plan]");
  await plan.locator("[name=title]").fill("Graph observation plan");
  await plan.locator("[name=discipline]").selectOption("discipline:01");
  await plan.locator("[name=targetLevel]").selectOption("4");
  await plan.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("[data-pl-task]")).toBeVisible();
  await page.goto("/en/courses/reader-math/units/counting/revisions/2/");
  await page.getByRole("link", { name: "Quadratic graph" }).click();
  await expect(page).toHaveURL(new RegExp(math + "$", "u"));
  await page.locator("[data-lab-run]").click();
  await expect(page.locator("[data-lab-status]")).toHaveText(
    "Observations ready",
  );
  await page.locator("[data-lab-keep]").click();
  await page.locator("[name=a]").fill("2");
  await page.locator("[name=level]").selectOption("4");
  await expect(page.locator("[data-lab-formula]")).toHaveText(
    "y = ax² + bx + c",
  );
  await page.locator("[data-lab-run]").click();
  await expect(page.locator("[data-lab-status]")).toHaveText(
    "Observations ready",
  );
  const first = page.locator("[data-lab-table] tr").first();
  await expect(first.locator("td")).toHaveText(["32", "16"]);
  await page.locator("[data-lab-next]").click();
  await expect(page.locator("[data-lab-row-range]")).toHaveText("17–32 / 65");
  await page
    .locator("[data-lab-notes]")
    .fill("The plotted value doubled in this comparison.");
  await page.locator("[data-lab-save]").click();
  await expect(page.locator("[data-lab-personal]")).toHaveText(
    "Saved to device notes",
  );
  await page.locator("[data-lab-bookmark]").click();
  await expect(page.locator("[data-lab-personal]")).toHaveText(
    "Bookmark saved",
  );
  await page.locator("[data-lab-plan] summary").click();
  await page.locator("[data-lab-plan-save]").click();
  await expect(page.locator("[data-lab-plan-status]")).toHaveText(
    "Experiment added to the learning plan",
  );
  await page.goto("/en/my-learning/planning/calendar/");
  const task = page
    .locator("[data-pl-output] article")
    .filter({ hasText: "Quadratic graph" });
  await expect(task.locator(`a[href="${math}"]`)).toBeVisible();
  await page.goto("/en/my-learning/notes/");
  await expect(page.locator(".pg-list")).toContainText(
    "The plotted value doubled",
  );
});

test("pauses and cancels a seeded run, rejects invalid values and resets", async ({
  page,
}) => {
  await page.goto("/en/laboratory/lab-frequency/1/");
  await page.locator("[name=probability]").fill("2");
  await page.locator("[data-lab-run]").click();
  await expect(page.locator("[data-lab-status]")).toContainText(
    "Check the allowed values",
  );
  await page.locator("[data-lab-reset]").click();
  await expect(page.locator("[name=probability]")).toHaveValue("0.5");
  await page.locator("[data-lab-run]").evaluate((node) => {
    (node as HTMLButtonElement).click();
    document.querySelector<HTMLButtonElement>("[data-lab-pause]")!.click();
  });
  await expect(page.locator("[data-lab-status]")).toHaveText("Paused");
  await page.locator("[data-lab-stop]").click();
  await expect(page.locator("[data-lab-status]")).toHaveText("Run cancelled");
  await expect(page.locator("[data-lab-save]")).toBeDisabled();
});

test("lazily opens a rotatable orbit and keeps accessible observations after context loss", async ({
  page,
  browserName,
}) => {
  const modules: string[] = [];
  page.on("request", (request) => {
    if (/_astro\/orbit[.\w-]*\.js/u.test(request.url()))
      modules.push(request.url());
  });
  await page.goto(orbit.replace("/en/", "/ar/"));
  const area = page.locator("[data-laboratory]");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(area).toHaveAttribute("lang", "ar");
  await page.addStyleTag({ content: "html {font-size: 200%}" });
  for (const width of [320, 390, 600, 601, 736, 768, 850, 1280, 1920]) {
    await page.setViewportSize({ width, height: width === 736 ? 360 : 700 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `${width}px`,
    ).toBeLessThanOrEqual(width + 1);
  }
  await page.emulateMedia({
    colorScheme: "dark",
    reducedMotion: "reduce",
    ...(browserName !== "webkit" ? { forcedColors: "active" as const } : {}),
  });
  const run = page.locator("[data-lab-run]");
  await run.focus();
  await run.press("Enter");
  await expect(page.locator("[data-lab-status]")).toHaveText("الملاحظات جاهزة");
  expect(modules).toHaveLength(0);
  await page.locator("[data-lab-open3d]").click();
  await expect(page.locator("[data-lab-space]")).toBeVisible();
  expect(modules).toHaveLength(1);
  await area.getByRole("button", { name: "تدوير إلى اليمين" }).click();
  await area.getByRole("combobox", { name: "البنية" }).selectOption("center");
  await expect(page.locator("[data-lab-structure-text]")).toContainText(
    "نقطة أصل إحداثيات النموذج",
  );
  await page.locator("[data-lab-space]").dispatchEvent("contextlost");
  await expect(page.locator("[data-lab-space]")).toBeHidden();
  await expect(page.locator("[data-lab-table]")).toBeVisible();
  const audit = await new AxeBuilder({ page })
    .include("[data-laboratory]")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(audit.violations).toEqual([]);
});

test("downloads a hashed orbit and runs it offline without caching private notes", async ({
  page,
  request,
  baseURL,
}) => {
  let disconnected = false;
  const proxy = await reviewProxy(baseURL!, (_req, response) => {
    if (!disconnected) return false;
    response.destroy();
    return true;
  });
  try {
    await readyOffline(page, proxy.origin + "/en/offline/");
    const catalog = await (await request.get("/offline-catalog.json")).json();
    const pack = catalog.packs.find(
      (item: { kind: string; path: string }) =>
        item.kind === "experiment" && item.path === orbit,
    );
    expect(pack.revisions).toEqual(["experiment:lab-orbit@1"]);
    const item = page.locator(`[data-pack-id="${pack.id}"]`);
    await item.getByRole("button", { name: "Download", exact: true }).click();
    await expect(
      item.getByRole("link", { name: "Open saved material" }),
    ).toHaveAttribute("href", orbit, { timeout: 30_000 });
    disconnected = true;
    await page.goto(
      proxy.origin + "/en/search/?library=1&scope=saved&s-kind=experiment",
    );
    const result = page.getByRole("link", { name: "Inclined circular orbit" });
    await expect(result).toBeVisible();
    await result.click();
    await page.locator("[data-lab-run]").click();
    await expect(page.locator("[data-lab-status]")).toHaveText(
      "Observations ready",
    );
    await page.locator("[data-lab-open3d]").click();
    await expect(page.locator("[data-lab-space]")).toBeVisible();
    await page.locator("[data-lab-notes]").fill("Private offline orbit note");
    await page.locator("[data-lab-save]").click();
    await expect(page.locator("[data-lab-personal]")).toHaveText(
      "Saved to device notes",
    );
    const exposed = await page.evaluate(async () => {
      const cache = await caches.open("pe15-content");
      for (const key of await cache.keys()) {
        if (
          (await (await cache.match(key))?.text())?.includes(
            "Private offline orbit note",
          )
        )
          return true;
      }
      return false;
    });
    expect(exposed).toBe(false);
    const manifest = await (await request.get(pack.pathToManifest)).json();
    const savedPage = manifest.files.find(
      (file: { path: string }) => file.path === orbit,
    );
    await page.evaluate(async (hash) => {
      const cache = await caches.open("pe15-content");
      await cache.put(
        "/__pe15/content/" + hash,
        new Response("damaged laboratory document"),
      );
    }, savedPage.sha256);
    await page.goto(proxy.origin + orbit);
    await expect(page.locator("[data-offline-missing]")).toBeVisible();
  } finally {
    await proxy.close();
  }
});
