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

test("uses a virtual Chromium authenticator for registration, purpose proof and account deletion", async ({
  page,
  context,
  browserName,
  baseURL,
}) => {
  test.skip(
    browserName !== "chromium",
    "Virtual authenticator is a Chromium DevTools test; physical devices are separate",
  );
  const local = new URL(baseURL!);
  local.hostname = "localhost"; // WebAuthn RP IDs must be domains. Chrome rejects an IP literal.
  await context.addCookies([
    { name: "pe_review_cohort", value: crypto.randomUUID(), url: local.origin },
  ]);
  await page.goto(local.origin + "/en/login/");
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send(
    "WebAuthn.addVirtualAuthenticator",
    {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    },
  );
  try {
    await page
      .getByRole("button", { name: "Create a new account with passkey setup" })
      .click();
    await choose(page);
    await page
      .getByRole("button", { name: "Register your first passkey" })
      .click();
    await expect(page.locator("[data-passkey-status]")).toHaveText(
      "Passkey registered.",
    );
    await expect(page.locator("[data-passkey-code]")).toHaveText(
      /^[A-Za-z0-9_-]{43}$/,
    );
    await page.getByRole("button", { name: "Hide recovery code" }).click();
    await page
      .getByRole("combobox", { name: "Action to verify" })
      .selectOption("delete");
    await page.getByRole("button", { name: "Verify with a passkey" }).click();
    await expect(page.locator("[data-passkey-status]")).toHaveText(
      /Identity verified/,
    );
    await page.locator("[data-passkey-confirm]").check();
    await page
      .getByRole("button", { name: "Continue with the verified action" })
      .click();
    await expect(page.locator("[data-account-status]")).toContainText(
      "Your account is closed",
    );
    expect(
      (
        await (
          await page.request.get(local.origin + "/api/account/session")
        ).json()
      ).account,
    ).toBeNull();
  } finally {
    await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
    await cdp.detach();
  }
});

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
  await expect(page.locator("[data-account]")).toHaveAttribute("lang", "ar");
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
    page.getByRole("heading", { name: "اربط سجلات تعلّمك بحسابك" }),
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
    .getByRole("button", { name: "المتابعة باستخدام حساب اختبار" })
    .focus();
  await page.keyboard.press("Enter");
  await choose(page);
  await expect(page).toHaveURL(/\/ar\/login\/$/u);
  await expect(
    page.getByRole("heading", { name: "حسابك", exact: true }),
  ).toBeFocused();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await expect(
    page.getByRole("heading", {
      name: "مفاتيح المرور وإجراءات الحساب الحساسة",
    }),
  ).toBeVisible();
  await expect(page.locator("[data-passkey-panel]")).toHaveAttribute(
    "lang",
    "ar",
  );
  expect(
    (
      await new AxeBuilder({ page })
        .include("[data-passkey-panel]")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
});

test("renders and navigates anonymous recovery and deletion requests with no private account identifier", async ({
  page,
}) => {
  const reference = "review-request-reference";
  let submitted: Record<string, unknown> | undefined;
  await page.route("**/api/account/privacy/**", async (route) => {
    if (route.request().url().endsWith("/available")) {
      await route.fulfill({
        json: { available: true, contact: "review@example.invalid" },
      });
      return;
    }
    const body = route.request().postDataJSON();
    if (route.request().url().endsWith("/submit")) {
      submitted = body;
      await route.fulfill({
        status: 202,
        json: { reference, status: "pending", appealAvailable: false },
      });
    } else if (route.request().url().endsWith("/appeal")) {
      await route.fulfill({
        json: { reference, status: "pending", appealAvailable: false },
      });
    } else {
      await route.fulfill({
        json: {
          reference,
          status: "rejected",
          reason: "insufficient-evidence",
          appealAvailable: true,
        },
      });
    }
  });
  await page.goto("/en/privacy-review/");
  await expect(page.getByLabel("Request status code")).toHaveValue(
    /^[A-Za-z0-9_-]{43}$/,
  );
  await page.getByLabel("Request type").selectOption("delete");
  await page.getByRole("button", { name: "Submit for review" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-privacy-status]")).toContainText(
    "Waiting for identity verification",
  );
  expect(Object.keys(submitted!).sort()).toEqual(["kind", "secret"]);
  expect(submitted!.kind).toBe("delete");
  await page.getByRole("button", { name: "Check request status" }).click();
  await expect(page.locator("[data-privacy-status]")).toContainText(
    "There is insufficient evidence",
  );
  await page.getByRole("button", { name: "Request another review" }).click();
  await expect(page.locator("[data-privacy-status]")).toContainText(
    "Waiting for identity verification",
  );
  await page.setViewportSize({ width: 320, height: 740 });
  await page.evaluate(() => {
    document.documentElement.dir = "rtl";
    document.documentElement.style.fontSize = "200%";
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const axe = await new AxeBuilder({ page })
    .include("[data-privacy-request]")
    .analyze();
  expect(axe.violations).toEqual([]);
  await page.unroute("**/api/account/privacy/**");
  await page.route("**/api/account/privacy/available", (route) =>
    route.fulfill({ status: 503, json: { error: "unavailable" } }),
  );
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Submit for review" }),
  ).toBeDisabled();
  await expect(page.locator("[data-privacy-status]")).toHaveText(
    "The request service is currently unavailable.",
  );
});
