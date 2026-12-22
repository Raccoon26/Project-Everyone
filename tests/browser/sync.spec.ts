import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readyOffline } from "./offline-support.ts";

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([
    { name: "pe_review_cohort", value: crypto.randomUUID(), url: baseURL! },
  ]);
});

async function signIn(page: Page, locale = "en") {
  const origin = test.info().project.use.baseURL!;
  const path = "/" + locale + "/login/";
  const start = await page.request.post("/api/account/start", {
    headers: { Origin: origin },
    data: { returnTo: path, confirm: true },
  });
  expect(start.ok()).toBe(true);
  const { location } = (await start.json()) as { location: string };
  const approval = await (await page.request.get(location)).text();
  const proof = /name="request" value="([A-Za-z0-9_-]{43})"/u.exec(
    approval,
  )?.[1];
  if (!proof) throw new Error("Review consent form did not render");
  const result = await page.request.post("/api/account/review-provider", {
    headers: { Origin: origin },
    form: { request: proof, subject: "learner-a" },
  });
  expect(result.ok()).toBe(true);
  await page.goto(path);
  await expect(page.locator("[data-sync-panel]")).toHaveAttribute(
    "lang",
    locale,
  );
  await expect(
    page.getByRole("heading", {
      name: locale === "ar" ? "مزامنة الحساب" : "Account sync",
    }),
  ).toBeVisible();
}

const copy = "Sync now or retry";
const consent =
  "I agree to sync this device's learning records with the account shown above.";
const syncStatus = (page: Page) => page.locator("[data-sync-status]");

test("preserves edits made under the offline worker and resumes only with account consent", async ({
  page,
  context,
}) => {
  let pushes = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/account/sync/push") pushes++;
  });
  await signIn(page);
  await readyOffline(page);
  await context.setOffline(true);
  await page.goto("/en/my-learning/notes/");
  await page.locator("[data-pg-editor] > summary").click();
  await page.getByLabel("Title", { exact: true }).fill("Offline sync note");
  await page
    .getByLabel("Note text")
    .fill("Written offline with a signed-in device");
  await expect(page.locator(".pg-list")).toContainText(
    "Written offline with a signed-in device",
  );
  await context.setOffline(false);
  await page.goto("/en/login/");
  await expect(page.getByRole("button", { name: copy })).toBeVisible();
  expect(pushes).toBe(0);
  await page.getByRole("checkbox", { name: consent }).check();
  await page.getByRole("button", { name: copy }).click();
  await expect(syncStatus(page)).toContainText("Sync complete");
  expect(pushes).toBe(1);
});

test("requires explicit consent and pushes only changed device records", async ({
  page,
}) => {
  const requests: { route: string; records: number }[] = [];
  const external: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1") external.push(url.hostname);
    if (url.pathname.includes("/api/account/sync/"))
      requests.push({
        route: url.pathname.split("/").at(-1)!,
        records: request.postDataJSON()?.events?.length ?? 0,
      });
  });
  await page.goto("/en/my-learning/notes/");
  await page.locator("[data-pg-editor] > summary").click();
  await page.getByLabel("Title", { exact: true }).fill("DEV14 synthetic note");
  await page.getByLabel("Note text").fill("Keep original on this device");
  await expect(page.locator(".pg-list")).toContainText(
    "Keep original on this device",
  );
  await signIn(page);
  expect(requests).toEqual([]);
  await page.getByRole("button", { name: copy }).click();
  await expect(syncStatus(page)).toContainText("Confirm the selected");
  expect(requests).toEqual([]);
  await page.getByRole("checkbox", { name: consent }).check();
  await page.getByRole("button", { name: copy }).click();
  await expect(syncStatus(page)).toContainText("Sync complete");
  expect(
    requests
      .filter(({ route }) => route === "push")
      .map(({ records }) => records),
  ).toEqual([1]);
  await page.getByRole("button", { name: copy }).click();
  await expect(syncStatus(page)).toContainText("Sync complete");
  expect(requests.filter(({ route }) => route === "push")).toHaveLength(1);
  expect(external).toEqual([]);
});

test("shows a delayed sync and allows manual recovery without starting on sign-in", async ({
  page,
}) => {
  await page.clock.install();
  await signIn(page);
  await page.getByRole("checkbox", { name: consent }).check();
  await page.context().setOffline(true);
  await expect(syncStatus(page)).toContainText("Offline");
  await page.getByRole("button", { name: copy }).click();
  await expect(syncStatus(page)).toContainText(
    "Device records are still available",
  );
  await page.context().setOffline(false);
  await expect(syncStatus(page)).toContainText("Ready to sync");
  const url = "**/api/account/sync/pull";
  await page.route(url, (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      headers: { "Retry-After": "30" },
      body: JSON.stringify({ error: "unavailable" }),
    }),
  );
  await page.getByRole("button", { name: copy }).click();
  await expect(syncStatus(page)).toContainText("Retry later");
  await page.unroute(url);
  let retries = 0;
  const countRetry = (request: import("@playwright/test").Request) => {
    if (request.url().endsWith("/api/account/sync/pull")) retries++;
  };
  page.on("request", countRetry);
  await page.getByRole("button", { name: copy }).click();
  await expect(syncStatus(page)).toContainText("Retry later");
  expect(retries).toBe(0);
  await page.clock.fastForward(30_001);
  await page.getByRole("button", { name: copy }).click();
  await expect(syncStatus(page)).toContainText("Sync complete");
  expect(retries).toBeGreaterThan(0);
  page.off("request", countRetry);
});

test("withdraws sync consent during a request and blocks further transmissions", async ({
  page,
}) => {
  await signIn(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let pulls = 0;
  await page.route("**/api/account/sync/pull", async (route) => {
    pulls++;
    await held;
    await route.abort().catch(() => undefined);
  });
  const control = page.getByRole("checkbox", { name: consent });
  try {
    await control.check();
    await page.getByRole("button", { name: copy }).click();
    await expect.poll(() => pulls).toBe(1);
    await control.uncheck();
    await expect(syncStatus(page)).toContainText("Confirm the selected");
    release();
    await page.getByRole("button", { name: copy }).click();
    await expect(syncStatus(page)).toContainText("Confirm the selected");
    expect(pulls).toBe(1);
  } finally {
    release();
  }
});

test("restores an account copy only after explicit device consent", async ({
  page,
}) => {
  await signIn(page);
  const account = (await (
    await page.request.get("/api/account/session")
  ).json()) as { account: string; csrf: string };
  const id = crypto.randomUUID();
  const now = Date.UTC(2026, 5, 1);
  const created = await page.request.post("/api/account/sync/push", {
    headers: {
      Origin: new URL(page.url()).origin,
      "Content-Type": "application/json",
      "X-Account-CSRF": account.csrf,
      "X-Account-Target": account.account,
    },
    data: {
      version: 1,
      confirm: true,
      events: [
        {
          event: crypto.randomUUID(),
          id,
          base: 0,
          record: {
            id,
            kind: "note",
            schemaVersion: 1,
            revision: 1,
            at: now,
            zone: "UTC",
            day: "2026-06-01",
            context: {},
            title: "DEV14 account copy",
            body: "Restored with consent",
            tags: [],
            created: now,
          },
        },
      ],
    },
  });
  expect(created.status()).toBe(200);
  const restore = page.getByRole("button", {
    name: "Merge account records into this device",
  });
  await restore.click();
  await expect(syncStatus(page)).toContainText("Confirm the selected");
  await page
    .getByRole("checkbox", { name: /I agree to add this account/ })
    .check();
  await restore.click();
  await expect(syncStatus(page)).toContainText("Account records were merged");
  await page.goto("/en/my-learning/notes/");
  await expect(page.locator(".pg-list")).toContainText("Restored with consent");
});

test("resumes a paged account backup after leaving and reopening the screen", async ({
  page,
}) => {
  await signIn(page);
  const positions: { cursor: number; snapshot?: number }[] = [];
  await page.route("**/api/account/sync/export", async (route) => {
    const { cursor, snapshot } = route.request().postDataJSON() as {
      cursor: number;
      snapshot?: number;
    };
    positions.push({ cursor, snapshot });
    await route.fulfill({
      json: {
        cursor: cursor + 1,
        snapshot: 13,
        more: cursor < 12,
        records: [],
      },
    });
  });
  const backup = page.getByRole("button", { name: "Download account backup" });
  await backup.click();
  await expect(syncStatus(page)).toContainText("Progress saved");
  expect(positions).toHaveLength(12);
  await page.reload();
  const download = page.waitForEvent("download");
  await backup.click();
  expect((await download).suggestedFilename()).toBe(
    "project-everyone-synced.jsonl",
  );
  expect(positions.at(-1)).toEqual({ cursor: 12, snapshot: 13 });
  await expect(syncStatus(page)).toContainText("Account backup ready");
});

test("keeps the sync controls usable for RTL, dark mode, keyboard and 200% text", async ({
  page,
}) => {
  await signIn(page, "ar");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 320, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  const permit = page.getByRole("checkbox", {
    name: "أوافق على مزامنة سجلات التعلّم لهذا الجهاز مع الحساب المعروض أعلاه.",
  });
  await permit.focus();
  await page.keyboard.press("Space");
  await expect(permit).toBeChecked();
  expect(
    (
      await new AxeBuilder({ page })
        .include("[data-sync-panel]")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
});
