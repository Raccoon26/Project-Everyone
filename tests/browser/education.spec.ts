import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { readyOffline, reviewProxy } from "./offline-support.ts";

const japan = "territory=JP&page=1&edition=curriculum%3Adev18-jp%402";
const history = "territory2=JP&page2=1&edition2=curriculum%3Adev18-jp%401";
const nz = "territory2=NZ&page2=1&edition2=curriculum%3Adev18-nz%402";
const practice = "territory=KR&page=1&edition=exam%3Adev18-practice%402";

test("compares local editions and preserves exact URLs across changes", async ({
  page,
}) => {
  const assets: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/education-data/")) assets.push(request.url());
  });
  await page.goto(`/ko/curricula/?${japan}&${history}`);
  const left = page.locator('[data-edition-side="0"]');
  const right = page.locator('[data-edition-side="1"]');
  await expect(left.locator("h2 bdi")).toHaveAttribute("lang", "ja");
  await expect(left.getByText("일본 합성 교육과정 2026")).toBeVisible();
  await expect(right.locator("h2")).toContainText("2025");
  await expect(
    page.getByRole("heading", { name: "개념과 단원 비교" }),
  ).toBeVisible();
  expect(new Set(assets).size).toBe(3);
  await right.locator("[name=country]").selectOption("NZ");
  await right.locator("[name=edition]").selectOption("curriculum:dev18-nz@2");
  await expect(right.locator("h2")).toHaveText("NZ synthetic curriculum 2026");
  await expect(right.getByText(/시행 예정/u)).toBeVisible();
  await expect(page).toHaveURL(/territory2=NZ/u);
  await page.reload();
  await expect(right.locator("h2")).toHaveText("NZ synthetic curriculum 2026");
  await left.getByRole("link", { name: "학습 계획에 추가" }).click();
  const plan = page.locator("[data-pl-plan]");
  await expect(plan.locator("[name=curriculum]")).toHaveValue(
    "curriculum:dev18-jp@2",
  );
  await expect(plan.locator("[name=country]")).toHaveValue("JP");
  await expect(plan.locator("[name=year]")).toHaveValue("2026");
});

test("connects exact practice candidates and timed session settings", async ({
  page,
}) => {
  await page.goto(`/en/exams/?${practice}`);
  const open = page.getByRole("link", {
    name: "Open practice assessment builder",
  });
  await expect(open).toBeVisible();
  await page.getByRole("link", { name: "Related practice questions" }).click();
  await expect(page.locator("[data-library-results] a").first()).toBeVisible();
  await page.goBack();
  await open.click();
  const builder = page.locator("[data-pl-blueprint]");
  await expect(builder.locator("[name=exam]")).toHaveValue(
    "exam:dev18-practice@2",
  );
  await expect(builder.locator("[name=minutes]")).toHaveValue("40");
  await builder.getByRole("button", { name: "Start assessment" }).click();
  await expect(page.getByText(/5 \/ 5/u)).toBeVisible();
});

test("uses only the two selected downloads for offline comparison", async ({
  page,
  request,
  baseURL,
}) => {
  let disconnected = false;
  const proxy = await reviewProxy(baseURL!, (_request, response) => {
    if (!disconnected) return false;
    response.destroy();
    return true;
  });
  try {
    await readyOffline(page, proxy.origin + "/en/offline/");
    const catalogue = await (await request.get("/offline-catalog.json")).json();
    for (const country of ["JP", "NZ"]) {
      const pack = catalogue.packs.find(
        ({ kind, openPath }: { kind: string; openPath?: string }) =>
          kind === "education" &&
          openPath?.startsWith(`/curricula/?territory=${country}&`),
      );
      expect(pack.revisions).toHaveLength(2);
      const card = page.locator(`[data-pack-id="${pack.id}"]`);
      await card.getByRole("button", { name: "Download", exact: true }).click();
      await expect(
        card.getByRole("link", { name: "Open saved material" }),
      ).toBeVisible();
    }
    disconnected = true;
    await page.goto(`${proxy.origin}/en/curricula/?${japan}&${nz}`);
    await expect(
      page.getByRole("heading", { name: "Compare concepts and units" }),
    ).toBeVisible();
    await expect(page.locator("[data-education-status]")).toBeEmpty();
  } finally {
    await proxy.close();
  }
});

test("keeps keyboard controls and reading order through RTL, narrow screens and enlargement", async ({
  page,
  browserName,
}) => {
  await page.goto(`/ar/curricula/?${japan}&${nz}`);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("[data-education]")).toHaveAttribute("lang", "ar");
  await expect(
    page.getByRole("heading", { name: "مقارنة المفاهيم والوحدات" }),
  ).toBeVisible();
  for (const [width, height] of [
    [320, 640],
    [736, 360],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 640, height: 840 });
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const firstCountry = page.locator('[data-edition-side="0"] [name=country]');
  await firstCountry.focus();
  await page.keyboard.press("Tab");
  await expect(
    page.locator('[data-edition-side="0"] [name=region]'),
  ).toBeFocused();
  await page.locator("[data-theme-picker]").selectOption("dark");
  await expect(page.locator("[data-education]")).toHaveCSS(
    "color",
    "rgb(230, 237, 244)",
  );
  await page.emulateMedia({
    colorScheme: "dark",
    reducedMotion: "reduce",
    ...(browserName !== "webkit" ? { forcedColors: "active" } : {}),
  });
  const results = await new AxeBuilder({ page })
    .include("[data-education]")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(results.violations).toEqual([]);
});
