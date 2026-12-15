import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([
    {
      name: "pe_review_cohort",
      value: crypto.randomUUID(),
      url: baseURL!,
    },
  ]);
});

async function choose(page: Page, name: "A" | "B" | "cancel" = "A") {
  await expect(
    page.getByRole("heading", { name: "Choose a review account" }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: name === "cancel" ? "Cancel sign-in" : "Review account " + name,
    })
    .click();
}

async function signIn(page: Page) {
  await page.goto("/en/login/");
  await page
    .getByRole("button", { name: "Continue with a review account" })
    .click();
  await choose(page);
  await expect(
    page.getByRole("heading", { name: "Your account" }),
  ).toBeVisible();
}

test("signs in without transferring, copies after confirmation, and keeps device records after logout", async ({
  page,
}) => {
  const external: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).hostname !== "127.0.0.1")
      external.push(request.url());
  });
  await page.goto("/en/my-learning/notes/");
  await page.locator("[data-pg-editor] > summary").click();
  await page.getByLabel("Title", { exact: true }).fill("DEV13 synthetic note");
  await page
    .getByLabel("Note text")
    .fill("Local record retained after sign-out");
  await expect(page.locator(".pg-list")).toContainText(
    "Local record retained after sign-out",
  );
  await signIn(page);
  const before = await page.request.get("/api/account/session");
  expect((await before.json()).transfers).toEqual([]);
  await page.getByRole("button", { name: "Preview device records" }).click();
  await expect(
    page.getByRole("heading", { name: "Transfer preview" }),
  ).toBeFocused();
  await expect(page.locator("[data-account-counts]")).toContainText("note");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(
    (await (await page.request.get("/api/account/session")).json()).transfers,
  ).toEqual([]);
  await page.getByRole("button", { name: "Preview device records" }).click();
  await page.getByRole("button", { name: "Copy this selection" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "The account confirmed the copy." }),
  ).toBeVisible();
  const file = (await page
    .getByRole("link", { name: /Download transfer/u })
    .getAttribute("href"))!;
  expect(await (await page.request.get(file)).text()).toContain(
    "DEV13 synthetic note",
  );
  await page.getByRole("button", { name: "Sign out on this device" }).click();
  await expect(
    page.getByRole("button", { name: "Continue with a review account" }),
  ).toBeVisible();
  expect((await page.request.get(file)).status()).toBe(401);
  await page.goto("/en/my-learning/notes/");
  await expect(page.locator(".pg-list")).toContainText(
    "Local record retained after sign-out",
  );
  expect(external).toEqual([]);
});

test("handles a cancelled sign-in, rejects a different account during verification, and deletes after confirmation", async ({
  page,
}) => {
  await page.goto("/en/login/");
  await page
    .getByRole("button", { name: "Continue with a review account" })
    .click();
  await choose(page, "cancel");
  const failed = page
    .getByRole("status")
    .filter({ hasText: "did not complete" });
  await expect(failed).toBeVisible();
  await signIn(page);
  const accountId = await page.locator("[data-account-id]").textContent();
  await page.getByRole("button", { name: "Verify this account again" }).click();
  await choose(page, "B");
  await expect(failed).toBeVisible();
  await expect(page.locator("[data-account-id]")).toHaveText(accountId!);
  await expect(
    page.getByRole("button", { name: "Delete this account and its transfers" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Verify this account again" }).click();
  await choose(page);
  const remove = page.getByRole("button", {
    name: "Delete this account and its transfers",
  });
  await remove.click();
  await expect(
    page.getByRole("heading", { name: "Your account" }),
  ).toBeVisible();
  await page.getByRole("checkbox", { name: /I confirm this action/u }).check();
  await remove.click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "The account and its transfers were deleted." }),
  ).toBeVisible();
  await signIn(page);
  await expect(page.locator("[data-account-id]")).not.toHaveText(accountId!);
});

test("keeps account review keyboard accessible at 320–1920px, in dark mode and RTL", async ({
  page,
}) => {
  await page.goto("/ar/login/");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("[data-account]")).toHaveAttribute("lang", "en");
  for (const width of [320, 390, 600, 768, 850, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await expect(
    page.getByRole("heading", { name: "Connect your learning records" }),
  ).toHaveCSS("color", "rgb(230, 237, 244)");
  expect(
    (
      await new AxeBuilder({ page })
        .include(".account-page")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page
    .getByRole("button", { name: "Continue with a review account" })
    .focus();
  await page.keyboard.press("Enter");
  await choose(page);
  await expect(page).toHaveURL(/\/ar\/login\/$/u);
  await expect(
    page.getByRole("heading", { name: "Your account" }),
  ).toBeFocused();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});
