import { existsSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const gallery = "/design-system/";
const portal = "/design-system/layouts/portal/";
const widths = [
  320, 360, 390, 599, 600, 601, 768, 820, 849, 850, 851, 1024, 1280, 1440, 1920,
];
const layoutIds = [
  "portal",
  "subjects",
  "lesson",
  "assessment",
  "dashboard",
  "lab",
  "institution",
  "admin",
  "login",
  "recovery",
  "print",
];

async function noDocumentOverflow(page: Page) {
  expect(
    await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollWidth - root.clientWidth;
    }),
  ).toBeLessThanOrEqual(1);
}

async function axe(page: Page) {
  const report = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(report.violations).toEqual([]);
}

test("all eleven review layouts render, while the public static build has no review pages", async ({
  page,
}) => {
  expect(
    existsSync(new URL("../../apps/web/dist/index.html", import.meta.url)),
  ).toBe(true);
  expect(
    existsSync(new URL("../../apps/web/dist/design-system", import.meta.url)),
  ).toBe(false);
  for (const layout of layoutIds) {
    const response = await page.goto(gallery + "layouts/" + layout + "/");
    expect(response?.ok()).toBe(true);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.locator(`[data-layout="${layout}"]`)).toBeVisible();
    await noDocumentOverflow(page);
    if (
      ["institution", "admin", "login", "recovery", "print"].includes(layout)
    ) {
      await expect(page.locator("[data-ad-slot]")).toHaveCount(0);
    }
  }
});

test("requested widths, responsive boundaries and landscape preserve the portal layout", async ({
  page,
}) => {
  await page.goto(portal);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await noDocumentOverflow(page);
    const orientation = width <= 600 ? "mobile" : "wide";
    if (orientation === "mobile")
      await expect(page.getByText("학문 분야 메뉴")).toBeVisible();
    else {
      const login = page.getByRole("link", { name: "로그인", exact: true });
      expect((await login.boundingBox())!.height).toBeLessThanOrEqual(44);
      const sidebar = page.getByRole("navigation", { name: "학문 분야" });
      await expect(sidebar).toBeVisible();
      const size = await sidebar.boundingBox();
      expect(Math.round(size!.width)).toBe(width <= 850 ? 177 : 217);
      const location = await page
        .getByRole("heading", { level: 1 })
        .boundingBox();
      expect(location!.x).toBeGreaterThanOrEqual(size!.x + size!.width);
    }
    const header = await page.locator("header.ds-header").boundingBox();
    const main = await page.locator("#main-content").boundingBox();
    expect(main!.y).toBeGreaterThanOrEqual(header!.y + header!.height - 1);
  }
  for (const [width, height] of [
    [667, 375],
    [1024, 768],
  ]) {
    await page.setViewportSize({ width: width!, height: height! });
    await noDocumentOverflow(page);
  }
});

test("mobile menu, registered subject and sub-discipline selection work by keyboard and touch-style input", async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(gallery);
  const skipLink = page.getByRole("link", { name: "본문으로 건너뛰기" });
  if (browserName === "webkit") await skipLink.focus();
  else await page.keyboard.press("Tab");
  await expect(skipLink).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();
  const disclosure = page.getByText("학문 분야 메뉴");
  await disclosure.focus();
  await page.keyboard.press("Space");
  const navigation = page.getByRole("navigation", { name: "학문 분야" });
  await expect(navigation).toBeVisible();
  await expect(
    navigation.locator('button[data-discipline^="discipline:"]'),
  ).toHaveCount(22);
  await navigation.getByText("수학·통계", { exact: true }).click();
  await navigation.getByRole("button", { name: "수학", exact: true }).click();
  await expect(
    navigation.getByRole("button", { name: "수학", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await navigation.getByText("수학 하위 학문").click();
  await navigation.getByRole("button", { name: "대수학" }).click();
  await expect(page.locator("[data-discipline-status]")).toHaveText(
    "선택: 대수학",
  );
  await expect(
    page.getByRole("navigation", { name: "주요 메뉴" }).getByText("관리자"),
  ).toHaveCount(0);
});

test("theme tokens, restoration, system media preference, and high contrast apply across navigation", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(gallery);
  const picker = page.getByRole("combobox", { name: "화면 테마" });
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );
  await picker.selectOption("dark");
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    "rgb(21, 28, 37)",
  );
  await page.reload();
  await expect(picker).toHaveValue("dark");
  await page.goto(portal);
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    "rgb(21, 28, 37)",
  );
  await picker.selectOption("contrast");
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    "rgb(0, 0, 0)",
  );
  await picker.selectOption("system");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    "rgb(21, 28, 37)",
  );
  await picker.selectOption("light");
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );
});

test("all script samples, RTL and 200% text remain usable with internal table scrolling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto(gallery);
  for (const language of [
    "ko",
    "ja",
    "en",
    "zh-Hans",
    "zh-Hant",
    "de",
    "ar",
    "he",
    "hi",
    "th",
  ]) {
    await expect(page.locator(`bdi[lang="${language}"]`).first()).toBeVisible();
  }
  await page
    .getByRole("combobox", { name: "레이아웃 방향" })
    .selectOption("rtl");
  await page.getByRole("checkbox", { name: "글자 200%" }).check();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveCSS("font-size", "32px");
  await noDocumentOverflow(page);
  const table = page.getByRole("region", { name: "교육과정 데이터 표 예시" });
  expect(
    await table.evaluate((node) => node.scrollWidth > node.clientWidth),
  ).toBe(true);
  await table.focus();
  await expect(table).toBeFocused();
  await page
    .getByRole("combobox", { name: "화면 테마" })
    .selectOption("contrast");
  await axe(page);
});

test("dialog traps and restores keyboard focus, confirmation, tabs and tooltip work", async ({
  page,
}) => {
  await page.goto(gallery);
  const opener = page.getByRole("button", { name: "확인 대화 열기" });
  await opener.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "선택을 확인할까요?" });
  await expect(dialog.getByRole("button", { name: "취소" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    dialog.getByRole("button", { name: "확인", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.click();
  await dialog.getByRole("button", { name: "확인", exact: true }).click();
  await expect(opener).toBeFocused();
  await expect(page.locator("[data-dialog-result]")).toHaveText(
    "확인했습니다.",
  );
  const tab = page.getByRole("tab", { name: "참고 자료" });
  await tab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "전문 용어" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("tabpanel")).toContainText("개념은");
  const tooltip = page.getByRole("button", { name: "입력 방법" });
  await tooltip.focus();
  await expect(page.getByRole("tooltip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toBeHidden();
});

test("input errors, loading, empty, and synthetic ad contexts do not depend on server actions", async ({
  page,
}) => {
  await page.goto(gallery);
  const email = page.getByRole("textbox", { name: "이메일 검증 예시" });
  await email.fill("wrong");
  await page.getByRole("button", { name: "입력 검증" }).click();
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("alert")).toHaveText(
    "이메일 형식으로 입력하세요.",
  );
  await email.fill("example@example.test");
  await page.getByRole("button", { name: "입력 검증" }).click();
  await expect(email).not.toHaveAttribute("aria-invalid");
  const states = page.getByRole("combobox", { name: "상태 예시" });
  await states.selectOption("error");
  await page.getByRole("button", { name: "다시 시도" }).click();
  await expect(
    page.getByRole("progressbar", { name: "목록 로딩" }),
  ).toBeVisible();
  await states.selectOption("empty");
  await expect(page.getByText("표시할 항목이 없습니다.")).toBeVisible();

  const ad = page.locator("[data-ad-slot]");
  await expect(ad).toHaveCount(1);
  await expect(page.locator("main > :last-child")).toHaveAttribute(
    "data-ad-slot",
    "",
  );
  await page.getByRole("checkbox", { name: "어린이 모드" }).check();
  await expect(ad).toBeHidden();
  await page.getByRole("checkbox", { name: "시험 응시 중" }).check();
  await page.getByRole("checkbox", { name: "어린이 모드" }).uncheck();
  await expect(ad).toBeHidden();
  await page.getByRole("checkbox", { name: "시험 응시 중" }).uncheck();
  await expect(ad).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(ad).toBeHidden();
  await expect(page.locator("header.ds-header")).toBeHidden();
});

test("explicit portal filter updates count and empty state without requests", async ({
  page,
}) => {
  await page.goto(portal);
  await page.getByRole("button", { name: "유아", exact: true }).click();
  await expect(
    page.getByText("조건에 해당하는 합성 과정이 없습니다."),
  ).toBeVisible();
  await page.getByRole("button", { name: "대학", exact: true }).click();
  await expect(page.locator("[data-course-level]:visible")).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "대학", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("representative light, dark and forced-color focus pass the accessibility smoke checks", async ({
  page,
  browserName,
}) => {
  await page.goto(portal);
  await axe(page);
  await page.getByRole("combobox", { name: "화면 테마" }).selectOption("dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await axe(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(
    await page.evaluate(
      () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    ),
  ).toBe(true);
  if (browserName === "chromium") {
    await page.emulateMedia({ forcedColors: "active" });
    const picker = page.getByRole("combobox", { name: "화면 테마" });
    await picker.focus();
    expect(
      await page.evaluate(() => matchMedia("(forced-colors: active)").matches),
    ).toBe(true);
    await expect(picker).toHaveCSS("outline-style", "solid");
  }
});

test("coarse pointer targets and mobile navigation support a tap", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 360, height: 780 },
    hasTouch: true,
  });
  try {
    const page = await context.newPage();
    await page.goto(gallery);
    const menu = page.getByText("학문 분야 메뉴");
    await menu.tap();
    const navigation = page.getByRole("navigation", { name: "학문 분야" });
    const all = navigation.getByRole("button", { name: "전체 학문 분야" });
    await expect(all).toBeVisible();
    await all.tap();
    await expect(all).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("button", { name: "확인", exact: true }),
    ).toHaveCSS("min-height", "44px");
  } finally {
    await context.close();
  }
});
