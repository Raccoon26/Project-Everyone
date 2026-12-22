import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readyOffline } from "./offline-support.ts";

test("prevents an older index request from overwriting the latest query", async ({
  page,
}) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requests = 0;
  await page.route("**/search-data/catalog.json", async (route) => {
    requests++;
    await held;
    await route.continue();
  });
  try {
    await page.goto("/en/search/?library=1&sq=archive&s-kind=question", {
      waitUntil: "domcontentloaded",
    });
    await expect.poll(() => requests).toBe(1);
    await page.locator("[data-library-cancel]").click();
    await expect(page.locator("[data-library-status]")).toContainText(
      "cancelled",
    );
    const input = page.locator("[data-library]").getByLabel("Search terms");
    await input.fill("two fractions");
    await input.press("Enter");
    release();
    await expect(
      page
        .locator("[data-library-list]")
        .getByRole("link", { name: "Two fractions", exact: true }),
    ).toBeVisible();
    await expect(page.locator("[data-library-list]")).not.toContainText(
      "Archive chronology",
    );
    expect(requests).toBe(1);
  } finally {
    release();
  }
});

test("finds an exact question revision and opens the existing graded practice session", async ({
  page,
}) => {
  const traffic: string[] = [];
  page.on("request", (event) => traffic.push(new URL(event.url()).pathname));
  await page.goto(
    "/en/search/?library=1&sq=two+fractions&s-kind=question&s-discipline=discipline%3A01",
  );
  const area = page.locator("[data-library]");
  const result = area.getByRole("link", { name: "Two fractions", exact: true });
  await expect(result).toBeVisible();
  expect(
    traffic.filter((path) => path.startsWith("/search-data/")).length,
  ).toBeLessThan(8);
  expect(
    traffic.some(
      (path) =>
        path.startsWith("/question-bank/") || path.startsWith("/grading-bank/"),
    ),
  ).toBe(false);
  await expect(result).toHaveAttribute(
    "href",
    /item=question%3Adev08-1&revision=1/u,
  );
  await result.click();
  await expect(page.locator("[data-bank-heading]")).toBeFocused();
  await expect(page.locator("[data-bank-heading]")).toContainText(
    "Two fractions",
  );
  await expect(page.getByRole("radio", { name: "One third" })).toBeVisible();

  await page.goto(
    "/en/search/?library=1&sq=" +
      encodeURIComponent("두분수비교") +
      "&s-kind=question&s-language=ko",
  );
  const translated = area.getByRole("link", {
    name: "두 분수 비교",
    exact: true,
  });
  await expect(translated).toHaveAttribute("href", /revision=1&language=ko/u);
  await translated.click();
  await expect(page.locator("[data-bank-heading]")).toContainText(
    "두 분수 비교",
  );
  await expect(page.getByRole("radio", { name: "3분의 1" })).toBeVisible();
});

test("links a worked example to its exact lesson and labels retired items", async ({
  page,
}) => {
  await page.goto("/en/search/?library=1&sq=classify+evidence&s-kind=example");
  const example = page
    .locator("[data-library-list]")
    .getByRole("link", { name: "Worked example: classify the evidence" });
  await expect(example).toBeVisible();
  await example.click();
  await expect(
    page.locator('[id="example-archive-interpretation-1"]'),
  ).toBeVisible();
  await page.goto("/en/search/?library=1&s-status=withdrawn");
  await expect(page.locator("[data-library-list]")).toContainText("Withdrawn");
  await expect(page.locator("[data-library-list]")).not.toContainText(
    "WITHDRAWN_BODY_SHALL_NOT_RENDER",
  );
});

test("shares filters and matches RTL, narrow text, keyboard and accessibility requirements", async ({
  page,
  browserName,
}) => {
  await page.goto(
    "/ar/search/?library=1&s-kind=question&s-discipline=discipline%3A01",
  );
  const area = page.locator("[data-library]");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(
    area.getByRole("link", { name: "Two fractions", exact: true }),
  ).toBeVisible();
  await page.addStyleTag({ content: "html {font-size:200%}" });
  for (const font of [
    "",
    "body {font-family:monospace;letter-spacing:0.12em}",
  ]) {
    const style = font ? await page.addStyleTag({ content: font }) : undefined;
    for (const width of [320, 390, 600, 601, 768, 850, 1280, 1920]) {
      await page.setViewportSize({ width, height: 700 });
      const scrollWidth = await page.evaluate(
        () => document.documentElement.scrollWidth,
      );
      expect(
        scrollWidth,
        `${width}px, ${font ? "wide fallback" : "default font"}`,
      ).toBeLessThanOrEqual(width + 1);
    }
    await style?.evaluate((element) => {
      element.parentNode?.removeChild(element);
    });
  }
  await page.emulateMedia({
    colorScheme: "dark",
    ...(browserName !== "webkit" ? { forcedColors: "active" as const } : {}),
  });
  await expect(area).toHaveAttribute("lang", "ar");
  const query = area.getByLabel("عبارات البحث");
  await query.fill("two fractions");
  await query.press("Enter");
  await expect(page).toHaveURL(/sq=two\+fractions/u);
  await expect(query).toBeFocused();
  await expect(
    area.getByRole("link", { name: "Two fractions", exact: true }),
  ).toBeVisible();
  const audit = await new AxeBuilder({ page })
    .include("[data-library]")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(audit.violations).toEqual([]);
});

test("searches downloaded question shards offline and reports corrupt cached pieces", async ({
  page,
  context,
  request,
}) => {
  test.setTimeout(90_000);
  await readyOffline(page);
  const catalog = await (await request.get("/offline-catalog.json")).json();
  const pack = catalog.packs.find(
    ({ path }: { path: string }) => path === "/en/practice/",
  );
  expect(pack.search).toEqual(expect.stringMatching(/^\/search-data\//));
  const scope = page.locator(`[data-pack-id="${pack.id}"]`);
  await scope.getByRole("button", { name: "Download", exact: true }).click();
  await expect(
    scope.getByRole("link", { name: "Open saved material" }),
  ).toBeVisible({ timeout: 40_000 });
  const indexed = await (await request.get(pack.search)).json();
  await context.setOffline(true);
  const url =
    "/en/search/?library=1&scope=saved&sq=two+fractions&s-kind=question";
  await page.goto(url);
  await expect(page.locator("[data-library-status]")).toContainText(
    "this device’s downloads",
  );
  await expect(
    page
      .locator("[data-library-list]")
      .getByRole("link", { name: "Two fractions", exact: true }),
  ).toBeVisible();
  await page.evaluate(async (digest) => {
    const cached = await caches.open("pe15-content");
    await cached.put(
      "/__pe15/content/" + digest,
      new Response("damaged search manifest"),
    );
  }, indexed.manifest.sha256);
  await page.reload();
  await expect(page.locator("[data-library-status]")).toContainText(
    "Part of the downloaded index is unavailable",
  );
  await expect(page.locator("[data-library-list] li")).toHaveCount(0);
});
