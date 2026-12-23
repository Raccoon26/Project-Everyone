import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { languageRegistry } from "../../packages/localization/src/routes.ts";

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
}

test("initial release language targets keep unavailable UI options clearly marked", async ({
  page,
}) => {
  await page.goto("/en/settings/");
  const display = page.locator('[name="displayLocale"]');
  await expect(display.locator('option[value="ko"]')).toBeEnabled();
  await expect(display.locator('option[value="en"]')).toBeEnabled();
  if (languageRegistry.ja?.status === "UI_AVAILABLE") {
    await expect(display.locator('option[value="ja"]')).toBeEnabled();
  } else {
    await expect(display.locator('option[value="ja"]')).toBeDisabled();
    await expect(display.locator('option[value="ja"]')).toContainText(
      "Translation review pending",
    );
  }
  await expect(display.locator('option[value="fr"]')).toBeDisabled();
  await expect(page.locator('[data-language-tier="initial"]')).toHaveCount(3);
  await expect(page.locator('[data-language-tier="expansion"]')).toHaveCount(
    Object.keys(languageRegistry).length - 3,
  );
  await expect(
    page.locator('[name="targetLocale"] option[value="fr"]'),
  ).toBeEnabled();
});

test("all 22 registered subjects and a Unicode subtopic are linked as static documents", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("학습 과정");
  await page
    .getByRole("navigation", { name: "하단 메뉴" })
    .getByRole("link", { name: "전체 학문 분야" })
    .click();
  const fields = await page
    .locator(".ds-content section li a")
    .evaluateAll((links) =>
      links.map((node) => ({
        href: node.getAttribute("href")!,
        title: node.textContent!.trim(),
      })),
    );
  expect(fields).toHaveLength(22);
  expect(new Set(fields.map(({ href }) => href)).size).toBe(22);
  for (const { href, title } of fields) {
    expect((await page.goto(href))?.ok(), href).toBe(true);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(
      page.getByRole("heading", { name: "지원 학습 수준" }),
    ).toBeVisible();
  }
  await expect(
    page.getByText("학습 자료 준비 중입니다. 현재 등록된 과정이 없습니다."),
  ).toBeVisible();
  await page.goto("/subjects/mathematics/");
  await page
    .locator(".ds-content")
    .getByRole("link", { name: "대수학", exact: true })
    .click();
  expect(decodeURIComponent(new URL(page.url()).pathname)).toBe(
    "/subjects/mathematics/대수학/",
  );
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("대수학");
  await page.getByRole("link", { name: "상위 학문으로 돌아가기" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("수학");
});

test("filters and pagination retain URL state across reload, back and forward without another request", async ({
  page,
}) => {
  await page.goto("/courses/");
  await expect
    .poll(() =>
      page.evaluate(
        () => performance.getEntriesByName("portal-language-resolved").length,
      ),
    )
    .toBe(1);
  const requestUrls: string[] = [];
  page.on("request", (request) => requestUrls.push(request.url()));
  const form = page.locator("[data-catalog-form]");
  const status = page.locator("[data-catalog-status]");
  await expect(status).toContainText("9건 · 1/2");
  await page.getByRole("link", { name: "다음 페이지" }).click();
  await expect(status).toContainText("9건 · 2/2");
  await form.getByLabel("학문 분야").selectOption("mathematics");
  await form.getByLabel("세부 학문").selectOption("mathematics/대수학");
  await form.getByLabel("학습 수준").selectOption("3");
  await form.getByLabel("정렬").selectOption("name");
  await form.getByRole("button", { name: "필터 적용" }).click();
  await expect(status).toContainText("1건");
  expect(new URL(page.url()).searchParams.get("level")).toBe("3");
  expect(requestUrls).toEqual([]);
  await page.reload();
  await expect(form.getByLabel("세부 학문")).toHaveValue("mathematics/대수학");
  await page.goBack();
  await expect(status).toContainText("9건 · 2/2");
  await page.goForward();
  await expect(status).toContainText("1건");
  await page.getByRole("link", { name: "필터 초기화" }).click();
  await expect(status).toContainText("9건 · 1/2");
  await page.getByRole("link", { name: "기초 수학", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("기초 수학");
  await expect(page.getByRole("heading", { name: "선수 지식" })).toBeVisible();
  await expect(page.getByText("예정 목차 · 학습 본문 준비 중")).toBeVisible();
});

test("search handles CJK, case, whitespace, symbols, long input and hostile text", async ({
  page,
}) => {
  await page.goto("/");
  const search = page.getByRole("search", { name: "통합 검색" });
  await search.getByRole("searchbox").fill("日本語");
  await search.getByRole("button", { name: "검색" }).click();
  const rows = page.locator("[data-catalog-results]");
  await expect(
    rows.getByRole("link", { name: "일본어", exact: true }),
  ).toBeVisible();
  await expect(rows.getByRole("link", { name: "일본어 기초" })).toBeVisible();
  const form = page.locator("[data-catalog-form]");
  for (const [query, result] of [
    ["  CALCULUS   1 ", "미적분학 I"],
    ["Ｃ＋＋", "프로그래밍 입문"],
    ["수학", "수학"],
  ]) {
    await form.getByRole("searchbox").fill(query!);
    await form.getByRole("button", { name: "검색", exact: true }).click();
    await expect(
      rows.getByRole("link", { name: result!, exact: true }),
    ).toBeVisible();
  }
  await rows.getByRole("link", { name: "수학", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("수학");
  const attack = '<img id="injected" src=x onerror=alert(1)>';
  const external: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(new URL(page.url()).origin))
      external.push(request.url());
  });
  await page.goto("/search/?q=" + encodeURIComponent(attack));
  await expect(page.locator("#catalog-query")).toHaveValue(attack);
  await expect(page.locator("#injected")).toHaveCount(0);
  await expect(
    page.getByText("검색 결과가 없습니다.", { exact: false }),
  ).toBeVisible();
  await page.goto("/search/?q=" + encodeURIComponent("学".repeat(140)));
  await expect(page.locator("#catalog-query")).toHaveValue("学".repeat(120));
  await expect(
    page.getByText("검색어는 처음 120자까지만 사용합니다."),
  ).toBeVisible();
  await page.goto("/search/?q=%20%20");
  await expect(page.locator("[data-catalog-status]")).toHaveText(
    "검색어를 입력하세요.",
  );
  expect(external).toEqual([]);
});

test("404, excluded routes and malformed filters retain recovery routes", async ({
  page,
}) => {
  for (const path of [
    "/subjects/unknown/",
    "/courses/unknown/",
    "/subjects/math%2Fphysics/",
    "/design-system/",
    "/foundation-check/",
    "/admin/",
    "/courses/fixture-1/",
  ]) {
    expect((await page.goto(path))?.status(), path).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "페이지를 찾을 수 없습니다",
    );
    const recovery = page.getByRole("navigation", { name: "복구 탐색" });
    for (const link of ["홈페이지", "전체 학문 분야", "통합 검색"])
      await expect(recovery.getByRole("link", { name: link })).toBeVisible();
  }
  await page.goto("/courses/?subject=law&topic=law%2Flegal-studies");
  await expect(page.locator("[data-catalog-status]")).toContainText("0건");
  await expect(page.locator("[data-catalog-warning]")).toBeEmpty();
  await page.goto("/courses/?level=10&page=-4&subject=javascript%3Avalue");
  await expect(
    page.getByText("알 수 없는 검색 또는 필터 값은 기본값으로 처리했습니다."),
  ).toBeVisible();
  await expect(page.locator("[data-catalog-status]")).toContainText(
    "9건 · 1/2",
  );
});

test("pending product routes and optional accounts preserve navigation", async ({
  page,
}) => {
  await page.goto("/");
  for (const title of [
    "문제 풀이",
    "실습·실험",
    "시험 대비",
    "나의 학습",
    "교사·교육기관",
  ]) {
    await page
      .getByRole("navigation", { name: "주요 메뉴" })
      .getByRole("link", { name: title })
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    if (title === "나의 학습") {
      await expect(page.locator("[data-pg-interactive]")).toBeVisible();
      await expect(page.locator(".pg-list").first()).toContainText(
        "학습 기록이 아직 없습니다.",
      );
    } else {
      await expect(page.locator(".ds-notice")).toContainText("준비 중");
    }
    await expect(page.locator("[data-ad-slot]")).toHaveCount(0);
  }
  await page.getByRole("link", { name: "로그인", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "로그인 및 회원가입",
  );
  await expect(page.getByText(/Google 로그인은 연결 준비 중/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "로그인 없이 학습하기" }),
  ).toHaveAttribute("href", "/subjects/");
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.locator("[data-ad-slot]")).toHaveCount(0);
  await page
    .getByRole("navigation", { name: "로그인" })
    .getByRole("link", { name: "이용 설정" })
    .click();
  await expect(page.locator(".portal-settings dt")).toHaveCount(8);
});

test("mobile navigation, theme and missing storage are usable without a service", async ({
  browser,
  baseURL,
  browserName,
}) => {
  const context = await browser.newContext({
    locale: "ko-KR",
    baseURL,
    viewport: { width: 390, height: 820 },
    hasTouch: true,
  });
  try {
    const page = await context.newPage();
    await page.goto("/");
    const skip = page.getByRole("link", { name: "본문으로 건너뛰기" });
    if (browserName === "webkit") await skip.focus();
    else await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#main-content")).toBeFocused();
    await page.getByText("학문 분야 메뉴").tap();
    const subjects = page.getByRole("navigation", { name: "학문 분야" });
    await subjects.getByText("수학·통계", { exact: true }).tap();
    await subjects.getByRole("link", { name: "수학", exact: true }).tap();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("수학");
    const picker = page.getByRole("combobox", { name: "화면 테마" });
    await picker.selectOption("dark");
    await page.reload();
    await expect(picker).toHaveValue("dark");
    await page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new Error("Denied storage");
      };
    });
    await picker.selectOption("contrast");
    await expect(
      page.getByText(/다음 방문에는 복원되지 않습니다/),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute(
      "data-theme",
      "contrast",
    );
    await noOverflow(page);
  } finally {
    await context.close();
  }
});

test("no JS retains the browsable catalog, pagination and recovery guidance", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    locale: "ko-KR",
    baseURL,
    javaScriptEnabled: false,
  });
  try {
    const page = await context.newPage();
    await page.goto("/");
    await page.getByRole("link", { name: "다음 페이지" }).click();
    await expect(page).toHaveURL(/\/courses\/page\/2\/$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "전체 과정 · 2페이지",
    );
    await expect(page.locator("[data-catalog-results] li")).toHaveCount(3);
    await page.goto("/search/");
    await expect(page.getByText(/JavaScript가 꺼져 있습니다/)).toBeVisible();
    await page
      .getByRole("link", { name: "검색하지 않고 전체 학문 분야 보기" })
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "전체 학문 분야",
    );
  } finally {
    await context.close();
  }
});

test("responsive product routes, reflow, contrast and scoped axe across engines", async ({
  page,
  browserName,
}) => {
  test.setTimeout(60_000);
  await page.goto("/");
  for (const width of [
    320, 360, 390, 599, 600, 601, 768, 820, 849, 850, 851, 1024, 1280, 1440,
    1920,
  ]) {
    await page.setViewportSize({ width, height: 840 });
    await noOverflow(page);
    if (width <= 600)
      await expect(page.getByText("학문 분야 메뉴")).toBeVisible();
    else
      await expect(
        page.getByRole("navigation", { name: "학문 분야" }),
      ).toBeVisible();
  }
  const routeList = [
    "/",
    "/subjects/",
    "/subjects/mathematics/",
    "/courses/",
    "/courses/calculus-1/",
    "/search/?q=日本語",
    "/missing/",
  ];
  for (const path of routeList) {
    for (const width of [320, 820, 1440]) {
      await page.setViewportSize({ width, height: 840 });
      await page.goto(path);
      await noOverflow(page);
    }
  }
  await page.setViewportSize({ width: 320, height: 840 });
  await page.goto("/search/?q=" + encodeURIComponent("教育".repeat(60)));
  await page.evaluate(() => {
    document.documentElement.dir = "rtl";
    document.documentElement.style.fontSize = "200%";
  });
  await page
    .getByRole("combobox", { name: "화면 테마" })
    .selectOption("contrast");
  await noOverflow(page);
  const scan = async () => {
    const report = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(report.violations).toEqual([]);
  };
  await scan();
  await page.goto("/");
  await page.getByRole("combobox", { name: "화면 테마" }).selectOption("dark");
  await scan();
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
    await expect(picker).toHaveCSS("outline-style", "solid");
  }
});

test("invalid navigation data leaves the static list and its links available", async ({
  page,
}) => {
  await page.route("**/courses/", async (route) => {
    const response = await route.fetch();
    const html = (await response.text()).replace(
      /data-index="[^"]+"/,
      'data-index="{invalid"',
    );
    await route.fulfill({ response, body: html });
  });
  await page.goto("/courses/");
  await expect(
    page.getByText(
      "목록을 불러올 수 없습니다. 페이지를 새로 고치거나 전체 학문 분야를 살펴보세요.",
    ),
  ).toBeVisible();
  await expect(page.locator("[data-catalog-form]")).toHaveAttribute(
    "inert",
    "",
  );
  await page.getByRole("link", { name: "기초 수학", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("기초 수학");
});
