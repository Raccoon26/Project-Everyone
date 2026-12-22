import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const admin = "/en/admin/";
async function login(page: Page, role: string) {
  await page.goto("/en/login/");
  await page
    .getByRole("button", { name: "Continue with a review account" })
    .click();
  await page.getByRole("button", { name: role, exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Your account" }),
  ).toBeVisible();
  await page.goto(admin);
}
const status = (page: Page) => page.locator("[data-editorial] [data-status]");

test("learner cannot read or mutate the private editorial workspace", async ({
  page,
  baseURL,
}) => {
  await page.goto(admin);
  await expect(status(page)).toContainText("Sign in");
  expect(
    await page.request
      .post("/api/account/editorial/studio", {
        headers: { Origin: baseURL! },
        data: { view: "list" },
      })
      .then((response) => response.status()),
  ).toBe(401);
  await login(page, "Review account A");
  await expect(status(page)).toContainText("Editorial access is unavailable");
  await expect(page.getByRole("button", { name: "Find content" })).toBeHidden();
  const session = (await page.request
    .get("/api/account/session")
    .then((response) => response.json())) as { csrf: string; account: string };
  const response = await page.request.post("/api/account/editorial/studio", {
    headers: {
      Origin: baseURL!,
      "X-Account-CSRF": session.csrf,
      "X-Account-Target": session.account,
    },
    data: { view: "list", query: {}, role: "publisher" },
  });
  expect(response.status()).toBe(403);
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(await response.text()).not.toContain("editorial-draft");
});

test("staff can filter, review requests and inspect private details with DESIGN-01C controls", async ({
  page,
  baseURL,
}) => {
  await page
    .context()
    .addCookies([
      { name: "pe_review_cohort", value: crypto.randomUUID(), url: baseURL! },
    ]);
  const external: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).hostname !== "127.0.0.1")
      external.push(request.url());
  });
  await login(page, "Editorial review: writer");
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
  });
  await expect(status(page)).toContainText("writer");
  await expect(
    page.locator('[data-for="retire"] option[value="DEPRECATED"]'),
  ).toHaveText("Deprecated");
  await expect(
    page.locator('[data-for="retire"] option[value="ARCHIVED"]'),
  ).toHaveText("Archived");
  await expect(
    page.locator('[data-for="withdraw"] option[value="rights"]'),
  ).toHaveText("Rights");
  await expect(
    page.locator('[data-for="withdraw"] option[value="safety"]'),
  ).toHaveText("Safety");
  await page.getByLabel("Title or ID").fill("editorial-draft");
  await page.getByRole("button", { name: "Find content" }).click();
  const item = page.getByRole("button", { name: /Editorial draft example/u });
  await expect(item).toBeVisible();
  await item.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Selected revision" }),
  ).toBeFocused();
  await expect(
    page.getByRole("region", { name: "Revision and review details" }),
  ).toContainText("editorial-draft");
  await expect(
    page
      .getByRole("combobox", { name: "Action", exact: true })
      .locator("option"),
  ).toHaveText(["batch", "submit"]);
  await page
    .getByRole("combobox", { name: "Action", exact: true })
    .selectOption("submit");
  await page.getByLabel("Reason or review evidence").fill("Synthetic exercise");
  await page.getByRole("button", { name: "Run action" }).click();
  await expect(status(page)).toContainText("Editorial action completed");
  await expect(
    page.getByRole("region", { name: "Revision and review details" }),
  ).toContainText("IN_REVIEW");
  await expect(page.locator("[data-ad-slot]")).toHaveCount(0);
  expect(
    (await new AxeBuilder({ page }).include("[data-editorial]").analyze())
      .violations,
  ).toEqual([]);
  for (const width of [320, 768, 1920]) {
    await page.setViewportSize({ width, height: 850 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 320, height: 800 });
  await page.evaluate(() => {
    document.documentElement.dir = "rtl";
    document.documentElement.style.fontSize = "200%";
    document.documentElement.dataset.theme = "dark";
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(321);
  await expect(page.getByRole("button", { name: "Run action" })).toBeVisible();
  expect(external).toEqual([]);
});

test("a delayed older filter response preserves keyboard focus and revision selection", async ({
  page,
  baseURL,
}) => {
  await page
    .context()
    .addCookies([
      { name: "pe_review_cohort", value: crypto.randomUUID(), url: baseURL! },
    ]);
  await login(page, "Editorial review: writer");
  await expect(status(page)).toContainText("writer");
  let intercepted!: () => void;
  let release!: () => void;
  const held = new Promise<void>((resolve) => (intercepted = resolve));
  const resume = new Promise<void>((resolve) => (release = resolve));
  let delayed = false;
  await page.route("**/api/account/editorial/studio", async (route) => {
    const body = route.request().postDataJSON() as {
      view?: string;
      query?: { q?: string };
    };
    if (
      !delayed &&
      body.view === "list" &&
      body.query?.q === "editorial-draft"
    ) {
      delayed = true;
      const response = await route.fetch();
      intercepted();
      await resume;
      await route.fulfill({
        response,
        headers: { ...response.headers(), "x-test-delayed-filter": "1" },
      });
    } else await route.continue();
  });
  await page.getByLabel("Title or ID").fill("editorial-draft");
  const find = page.getByRole("button", { name: "Find content" });
  try {
    await find.click();
    await held;
    const recent = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/account/editorial/studio") &&
        response.request().postDataJSON()?.query?.q === "editorial-draft" &&
        response.headers()["x-test-delayed-filter"] !== "1",
    );
    await find.click();
    await (await recent).finished();
    await expect(status(page)).toContainText("1 revisions shown");
    const item = page.getByRole("button", { name: /Editorial draft example/u });
    await expect(item).toBeVisible();
    await item.focus();
    const older = page.waitForResponse(
      (response) => response.headers()["x-test-delayed-filter"] === "1",
    );
    release();
    await (await older).finished();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(item).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("heading", { name: "Selected revision" }),
    ).toBeFocused();
    await expect(
      page.getByRole("region", { name: "Revision and review details" }),
    ).toContainText("editorial-draft");
  } finally {
    release();
  }
});

test("separate accounts share only a granted cohort and cannot set each other's target", async ({
  page,
  browser,
  baseURL,
}) => {
  const cohort = crypto.randomUUID();
  await page
    .context()
    .addCookies([{ name: "pe_review_cohort", value: cohort, url: baseURL! }]);
  await login(page, "Editorial review: writer");
  await page.getByRole("button", { name: /Editorial draft example/u }).click();
  await page
    .getByRole("combobox", { name: "Action", exact: true })
    .selectOption("submit");
  await page
    .getByLabel("Reason or review evidence")
    .fill("Synthetic review request");
  await page.getByRole("button", { name: "Run action" }).click();
  await expect(status(page)).toContainText("completed");
  const account = (await page.request
    .get("/api/account/session")
    .then((response) => response.json())) as { account: string };
  const context = await browser.newContext({ baseURL });
  try {
    await context.addCookies([
      { name: "pe_review_cohort", value: cohort, url: baseURL! },
    ]);
    const reviewer = await context.newPage();
    await login(reviewer, "Editorial review: language");
    await expect(
      reviewer.getByRole("button", {
        name: /Editorial draft example.*IN_REVIEW/u,
      }),
    ).toBeVisible();
    await expect(
      reviewer
        .getByRole("combobox", { name: "Action", exact: true })
        .locator("option"),
    ).toHaveText(["review"]);
    const session = (await reviewer.request
      .get("/api/account/session")
      .then((response) => response.json())) as { csrf: string };
    const response = await reviewer.request.post(
      "/api/account/editorial/studio",
      {
        headers: {
          Origin: baseURL!,
          "X-Account-CSRF": session.csrf,
          "X-Account-Target": account.account,
        },
        data: { view: "list", query: {} },
      },
    );
    expect(response.status()).toBe(409);
  } finally {
    await context.close();
  }
});
