import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const base = "/en/courses/reader-media/units/dev06-";

test("renders math, raster, accessible charts and structured map without third-party requests", async ({
  page,
}) => {
  const external: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith("http://127.0.0.1:"))
      external.push(request.url());
  });
  const response = await page.goto(base + "1/");
  expect(response?.headers()["x-robots-tag"]).toBe("noindex");
  await expect(page.locator("math")).toHaveCount(2);
  await expect(page.locator("math mtable")).toBeVisible();
  const image = page.locator("[data-media-kind=image] img");
  await image.scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      image.evaluate((element: HTMLImageElement) => element.naturalWidth),
    )
    .toBe(96);
  await expect(image.locator("..")).toHaveAttribute(
    "href",
    /^\/learning-media\/[a-f0-9]+\.png$/,
  );
  await expect(page.locator("figure[data-media-kind=chart] table")).toHaveCount(
    5,
  );
  const schematic = page.locator("figure[data-media-kind=diagram]");
  await expect(schematic.locator("svg")).toHaveAttribute(
    "aria-label",
    "Triangle and observation marker",
  );
  await expect(
    schematic.getByText("Triangle and observation marker", { exact: true }),
  ).toBeVisible();
  const legend = page.locator(".lr-chart-legend");
  await expect(legend.locator("li")).toHaveText(["Sample A", "Sample B"]);
  await expect(legend.locator("path").last()).toHaveAttribute(
    "stroke-dasharray",
    "3 2",
  );
  for (const width of [
    320, 360, 390, 599, 600, 601, 768, 820, 849, 850, 851, 1024, 1280, 1440,
    1920,
  ]) {
    await page.setViewportSize({ width, height: 850 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    expect(
      await page
        .locator("[data-axis-label=y]")
        .evaluateAll((labels) =>
          labels.every(
            (label) =>
              (label as SVGTextElement).getBBox().x +
                (label as SVGTextElement).getBBox().width <=
              28,
          ),
        ),
    ).toBe(true);
  }
  expect(
    (
      await new AxeBuilder({ page })
        .include(".lr-article")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.setViewportSize({ width: 390, height: 850 });
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  await expect(page.locator("math").first()).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.goto(base + "6/");
  await expect(page.locator("figure[data-media-kind=map] svg")).toBeVisible();
  await expect(
    page.locator("figure[data-media-kind=diagram] time").first(),
  ).toHaveText("1900-01-01");
  expect(external).toEqual([]);
});

test("decodes real audio, changes speed, pauses and preserves a printable transcript", async ({
  page,
  context,
}) => {
  await page.goto(base + "10/");
  const audio = page.locator("audio");
  await expect(audio).toHaveAttribute("preload", "none");
  expect(
    await audio.evaluate((element: HTMLAudioElement) => element.paused),
  ).toBe(true);
  await expect(page.locator("ruby rt")).toHaveCount(2);
  const checkbox = page.getByRole("checkbox", {
    name: "Show pronunciation guides",
  });
  await checkbox.uncheck();
  await expect(page.locator("ruby rt").first()).toBeHidden();
  await checkbox.check();
  await expect(page.locator("ruby rt").first()).toBeVisible();
  await page.getByLabel("Playback speed").selectOption("0.75");
  await page.evaluate(() => {
    const control = document.createElement("button");
    control.textContent = "Test play";
    control.addEventListener("click", () => {
      const audio = document.querySelector("audio")!;
      void audio.play();
    });
    document.body.prepend(control);
  });
  await page.getByRole("button", { name: "Test play" }).click();
  await expect
    .poll(() =>
      audio.evaluate((element: HTMLAudioElement) => element.currentTime),
    )
    .toBeGreaterThan(0);
  expect(
    await audio.evaluate((element: HTMLAudioElement) => element.duration),
  ).toBeCloseTo(1);
  await audio.evaluate((element: HTMLAudioElement) => {
    element.currentTime = 0.15;
    element.pause();
  });
  expect(
    await audio.evaluate((element: HTMLAudioElement) => [
      element.paused,
      element.playbackRate,
    ]),
  ).toEqual([true, 0.75]);
  await page.emulateMedia({ media: "print" });
  await expect(audio).toBeHidden();
  await expect(page.locator(".lr-transcript")).toContainText(
    "synthesized steady tone",
  );
  await context.setOffline(true);
  await expect(page.locator(".lr-transcript")).toBeVisible();
  await context.setOffline(false);
});

test("keeps static alternatives in RTL with JavaScript disabled", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    baseURL,
  });
  try {
    const page = await context.newPage();
    await page.goto(base.replace("/en/", "/ar/") + "6/");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(
      page.getByText("Fictional dates for chronological reading."),
    ).toBeVisible();
    await expect(
      page.locator("figure[data-media-kind=chart] table"),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});

test("resolves shared media in all 22 disciplines and the additional field", async ({
  request,
}) => {
  const names = new Set<string>();
  for (let unit = 1; unit <= 23; unit++) {
    const response = await request.get(base + unit + "/");
    expect(response.ok()).toBe(true);
    const html = await response.text();
    expect(html).toContain("DEV06_SYNTHETIC");
    expect(html).toContain('data-media-kind="chart"');
    const raster = /src="(\/learning-media\/[a-f0-9]+\.png)"/.exec(html);
    expect(raster).toBeTruthy();
    names.add(raster![1]!);
  }
  expect(names.size).toBe(1);
});
