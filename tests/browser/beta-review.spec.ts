import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("guest selects a discipline, solves a question and retains its result when changing language", async ({
  page,
}) => {
  await page.goto("/en/practice/");
  const form = page.locator("[data-bank-form]");
  await form.locator('[name="discipline"]').selectOption("discipline:01");
  await form.locator('[name="type"]').selectOption("choice");
  await form.locator('[name="level"]').selectOption("1");
  await form.locator('[name="count"]').fill("1");
  await form.locator('[name="seed"]').fill("314");
  await form.locator('button[type="submit"]').click();
  await expect(page.locator("[data-bank-heading]")).toContainText(
    "Two fractions",
  );
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let modelRequested = false;
  await page.route("**/grading-bank/models/**", async (route) => {
    modelRequested = true;
    await held;
    await route.continue();
  });
  await page.getByRole("radio", { name: "One third" }).check();
  try {
    await page.locator("[data-bank-review]").click();
    await page.locator("[data-bank-submit]").click();
    await expect.poll(() => modelRequested).toBe(true);
    // The submitted draft can finish before its grading model returns.
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            new Promise<boolean>((resolve, reject) => {
              const open = indexedDB.open("project-everyone-progress");
              open.onerror = () => reject(open.error);
              open.onsuccess = () => {
                const db = open.result;
                const request = db
                  .transaction("records")
                  .objectStore("records")
                  .getAll();
                request.onerror = () => {
                  db.close();
                  reject(request.error);
                };
                request.onsuccess = () => {
                  const rows = request.result as {
                    row?: { kind?: string; session?: { state?: string } };
                  }[];
                  resolve(
                    rows.some(
                      ({ row }) =>
                        row?.kind === "draft" &&
                        row.session?.state === "submitted",
                    ),
                  );
                  db.close();
                };
              };
            }),
        ),
      )
      .toBe(true);
    await expect(page.locator("[data-pg-practice-status]")).toHaveText(
      "Saving to this device…",
    );
    await expect(page.locator("[data-gr-results]")).not.toBeVisible();
  } finally {
    release();
  }
  await expect(page.locator("[data-gr-results]")).toBeFocused();
  await expect(page.locator("[data-pg-practice-status]")).toHaveText(
    "Saved to this device.",
  );
  await page.goto("/en/my-learning/grades/");
  await expect(page.locator(".pg-list")).toContainText("0 /");
  await page.locator(".portal-language-menu > summary").click();
  await page.locator('[data-language-choice="ko"]').click();
  await expect(page).toHaveURL(/\/my-learning\/grades\/$/u);
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
  await expect(page.locator(".pg-list")).toContainText("0 /");
});

test("beta controls use the authored RTL labels in high contrast and dark review", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/ar/settings/");
  const panel = page.locator("[data-beta-panel]");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(panel).toHaveAttribute("lang", "ar");
  await expect(
    panel.getByRole("heading", {
      name: "المشاركة في النسخة التجريبية والتشخيص",
    }),
  ).toBeVisible();
  for (const theme of ["dark", "contrast"]) {
    await page.evaluate(
      (value) => (document.documentElement.dataset.theme = value),
      theme,
    );
    expect(
      (await new AxeBuilder({ page }).include("[data-beta-panel]").analyze())
        .violations,
    ).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(321);
  }
});

test("a failed evaluation write remains visible when a later evaluation saves", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    let failed = false;
    IDBObjectStore.prototype.put = function (value, key) {
      if (!failed && value?.row?.kind === "attempt") {
        failed = true;
        throw new DOMException("Fixture quota limit", "QuotaExceededError");
      }
      return original.call(this, value, key);
    };
  });
  await page.goto("/en/practice/");
  const form = page.locator("[data-bank-form]");
  await form.locator('[name="type"]').selectOption("choice");
  await form.locator('[name="count"]').fill("2");
  await form.locator('[name="seed"]').fill("314");
  await form.locator('button[type="submit"]').click();
  await expect(page.locator("[data-bank-heading]")).toBeFocused();
  await page.locator('[data-bank-fields] input[type="radio"]').first().check();
  await page.locator("[data-bank-next]").click();
  await expect(page.locator("[data-bank-heading]")).toBeFocused();
  await page.locator('[data-bank-fields] input[type="radio"]').first().check();
  await page.locator("[data-bank-review]").click();
  await page.locator("[data-bank-submit]").click();
  await expect(page.locator("[data-gr-results]")).toBeFocused();
  await expect(page.locator("[data-pg-practice-status]")).toContainText(
    "The record could not be saved",
  );
  await page.goto("/en/my-learning/grades/");
  await expect(page.locator(".pg-list > li")).toHaveCount(1);
  await expect(page.locator(".pg-list")).not.toContainText(
    "No learning records yet.",
  );
});
