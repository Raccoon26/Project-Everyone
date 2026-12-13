import { expect, test } from "@playwright/test";

test("the isolated fixture build adds a 23rd field, nested routes and paginated searchable courses", async ({
  page,
}) => {
  await page.goto("/subjects/");
  const list = page.locator(".ds-content");
  await expect(list.locator("section li a")).toHaveCount(23);
  await list.getByRole("link", { name: "NAVIGATION_FIXTURE 융합학" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "NAVIGATION_FIXTURE 융합학",
  );
  await expect(
    page.locator(".ds-content section").first().getByRole("link"),
  ).toHaveCount(4);
  await page
    .getByRole("link", { name: "합성 세부 분야 1", exact: true })
    .last()
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "합성 세부 분야 1",
  );

  await page.goto("/courses/?subject=" + encodeURIComponent("fixture-융합"));
  await expect(page.locator("[data-catalog-status]")).toContainText(
    "11건 · 1/2",
  );
  await expect(page.locator("[data-catalog-results] li")).toHaveCount(6);
  await page.getByRole("link", { name: "다음 페이지" }).click();
  await expect(page.locator("[data-catalog-status]")).toContainText(
    "11건 · 2/2",
  );
  await expect(page.locator("[data-catalog-results] li")).toHaveCount(5);
  await page.getByRole("link", { name: "이전 페이지" }).click();
  await page.getByRole("link", { name: /NAVIGATION_FIXTURE 국제융합/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "NAVIGATION_FIXTURE 국제융합",
  );
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(
    await page.evaluate(() => document.documentElement.clientWidth),
  );

  await page.goto("/search/?q=NAVIGATION_FIXTURE");
  await expect(page.locator("[data-catalog-status]")).toContainText("16건");
  expect((await page.goto("/courses/fixture-12/"))?.status()).toBe(404);
  expect((await page.goto("/courses/fixture-13/"))?.status()).toBe(404);
});

test("previous URLs render static recovery links to registered subject and course", async ({
  browser,
  baseURL,
}) => {
  const page = await browser.newPage({ javaScriptEnabled: false, baseURL });
  await page.goto("/subjects/former-interdisciplinary/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "주소가 변경되었습니다",
  );
  await page.getByRole("link", { name: /NAVIGATION_FIXTURE 융합학/ }).click();
  await expect(page).toHaveURL(/\/subjects\/fixture-%EC%9C%B5%ED%95%A9\/$/i);
  await page.goto("/courses/former-fixture-course/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "주소가 변경되었습니다",
  );
  await page.getByRole("link", { name: /NAVIGATION_FIXTURE 국제융합/ }).click();
  await expect(page).toHaveURL(/\/courses\/fixture-1\/$/);
  await page.close();
});
