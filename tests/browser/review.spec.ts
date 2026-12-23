import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const review = "/en/my-learning/review/";
const mistakes = "/en/my-learning/mistakes/";
const database = "project-everyone-progress";
async function open(page: Page, location = review) {
  await page.goto(location);
  await expect(page.locator("[data-review-app]")).toBeVisible();
}
async function practice(page: Page, filters: Record<string, string>) {
  await page.goto("/en/practice/");
  const form = page.locator("[data-bank-form]");
  for (const [name, value] of Object.entries(filters))
    await form.locator("[name=" + name + "]").selectOption(value);
  await form.locator("[name=count]").fill("1");
  await form.locator("[name=seed]").fill("314");
  await form.locator("button[type=submit]").click();
  await expect(page.locator("[data-bank-heading]")).toBeFocused();
}
async function submit(page: Page) {
  await page.locator("[data-bank-review]").click();
  await page.locator("[data-bank-submit]").click();
  await expect(page.locator("[data-gr-results]")).toBeFocused();
  await expect(page.locator("[data-pg-practice-status]")).toHaveText(
    "Saved to this device.",
  );
}
async function card(page: Page, front: string, back: string, deck?: string) {
  await open(page, review + "cards/");
  const editor = page.locator("[data-card-editor]");
  await editor.locator("summary").click();
  await editor.getByLabel("Front", { exact: true }).fill(front);
  await editor.getByLabel("Back", { exact: true }).fill(back);
  if (deck)
    await editor.locator("select[name=decks]").selectOption({ label: deck });
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("[data-review-output]")).toContainText(front);
}

test("projects real mistakes, retries the exact approved question and shows independent review results", async ({
  page,
}) => {
  const outside: string[] = [];
  page.on("request", (item) => {
    const url = new URL(item.url());
    if (url.hostname !== "127.0.0.1") outside.push(url.hostname);
  });
  await practice(page, { type: "choice", level: "1" });
  await page.getByRole("radio", { name: "One third" }).check();
  await submit(page);
  await open(page, mistakes);
  await expect(
    page.getByRole("heading", { name: "Two fractions" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Retry this question" }).click();
  await expect(page.locator("[data-bank-heading]")).toContainText(
    "Two fractions",
  );
  await page.getByRole("radio", { name: "One half" }).check();
  await submit(page);
  await open(page, mistakes);
  await page.getByRole("link", { name: "Practice related questions" }).click();
  await expect(page.locator("[data-bank-heading]")).toContainText(
    "Compare eighths and quarters",
  );
  await page.locator("[data-bank-fields] input").fill("3");
  await submit(page);
  await open(page, review + "statistics/");
  await expect(page.locator("[data-review-output]")).toContainText("1 / 1");
  await expect(page.locator("[data-review-output] tbody tr")).toHaveCount(2);
  await page.goto("/en/my-learning/grades/");
  await expect(page.locator(".pg-list")).toContainText("Incorrect");
  await expect(page.locator(".pg-list")).toContainText("Graded retry");
  expect(outside).toEqual([]);
});

test("uses a partial score and creates a distinct checked generator replay", async ({
  page,
}) => {
  await practice(page, { type: "matrix" });
  await page.getByLabel("First cell").fill("4");
  await submit(page);
  await open(page, mistakes);
  await expect(page.locator("[data-review-output]")).toContainText(
    "Partially correct",
  );
  await practice(page, { mode: "generated", discipline: "discipline:01" });
  const question = await page.locator("[data-bank-prompt]").innerText();
  await page.locator("[data-bank-fields] input").first().fill("987654");
  await submit(page);
  await open(page, mistakes);
  await page.getByRole("link", { name: "Try a new variation" }).click();
  await expect(page.locator("[data-bank-heading]")).toBeFocused();
  expect(await page.locator("[data-bank-prompt]").innerText()).not.toBe(
    question,
  );
  await page.reload();
  await expect(page.locator("[data-bank-heading]")).toBeFocused();
  await open(page, review);
  await page
    .getByRole("link", { name: "Question reviews", exact: true })
    .click();
  await expect(page.locator("[data-bank-steps] button")).toHaveCount(2);
  await page.locator("[data-bank-next]").click();
  await expect(page.locator("[data-bank-heading]")).toBeFocused();
});

test("creates decks and cards, resumes a local session offline and saves only one rating", async ({
  page,
  context,
}) => {
  await open(page, review + "decks/");
  const editor = page.locator("[data-deck-editor]");
  await editor.locator("summary").click();
  await editor.getByLabel("Title").fill("Language review");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("[data-review-output]")).toContainText(
    "Language review",
  );
  await card(
    page,
    "漢字 · Mixed script",
    "私のカード · <em>plain text</em>",
    "Language review",
  );
  await page
    .getByRole("button", { name: "Study cards", exact: true })
    .first()
    .click();
  await expect(page.locator("[data-review-session]")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Resume review session" }).click();
  await context.setOffline(true);
  await expect(page.locator("[data-review-offline]")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Good", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Reveal answer" }).click();
  await expect(page.locator("[data-review-session]")).toContainText(
    "<em>plain text</em>",
  );
  await expect(page.locator("[data-review-session] em")).toHaveCount(0);
  await page.getByRole("button", { name: "Good", exact: true }).click();
  await expect(page.locator("[data-review-status]")).toHaveText(
    "Saved to this device.",
  );
  await context.setOffline(false);
  await open(page, review + "statistics/");
  await expect(page.locator("[data-review-output] table")).toContainText(
    "Good",
  );
  await expect(page.locator("[data-review-output] tbody tr")).toHaveCount(1);
  await page.goto("/en/my-learning/data/");
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download JSON backup" }).click();
  const path = await (await file).path();
  await page.locator("input[type=file]").setInputFiles(path);
  await page.getByRole("button", { name: "Preview backup" }).click();
  await page
    .getByRole("button", { name: "Merge with current records" })
    .click();
  await expect(page.locator("[data-pg-preview-info]")).toContainText(
    "Records added · 0",
  );
});

test("rejects an outdated card review in another tab and reports quota failure", async ({
  page,
  context,
}) => {
  await card(page, "Concurrent card", "Verified answer");
  await page
    .getByRole("button", { name: "Study cards", exact: true })
    .first()
    .click();
  const other = await context.newPage();
  await open(other, review + "cards/");
  await other.getByRole("button", { name: "Resume review session" }).click();
  await page.getByRole("button", { name: "Reveal answer" }).click();
  await other.getByRole("button", { name: "Reveal answer" }).click();
  await page.getByRole("button", { name: "Good", exact: true }).click();
  await expect(page.locator("[data-review-status]")).toHaveText(
    "Saved to this device.",
  );
  await other.getByRole("button", { name: "Hard", exact: true }).click();
  await expect(other.locator("[data-review-status]")).toContainText(
    "different revision",
  );
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (
      value: { row?: { kind?: string } },
      key?: IDBValidKey,
    ) {
      if (value?.row?.kind === "review-card")
        throw new DOMException("Simulated quota", "QuotaExceededError");
      return original.call(this, value, key);
    };
  });
  await page.locator("[data-card-editor] summary").click();
  await page.getByLabel("Front", { exact: true }).fill("Quota card");
  await page.getByLabel("Back", { exact: true }).fill("Preserved edit");
  await page
    .locator("[data-card-editor]")
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await expect(page.locator("[data-review-status]")).not.toHaveText(
    "Saved to this device.",
  );
  await expect(page.getByLabel("Back", { exact: true })).toHaveValue(
    "Preserved edit",
  );
  await expect(page.locator("[data-review-output]")).not.toContainText(
    "Quota card",
  );
});

test("upgrades the DEV-09 stores without replacing records and keeps review routes accessible", async ({
  page,
}) => {
  await page.goto("/en/404/");
  await page.evaluate(async (name) => {
    await new Promise<void>((resolve, reject) => {
      const start = indexedDB.open(name, 2);
      start.onupgradeneeded = () => {
        const db = start.result;
        const records = db.createObjectStore("records", { keyPath: "id" });
        for (const index of [
          "byKind",
          "byScope",
          "byTerm",
          "bySession",
          "byContent",
        ])
          records.createIndex(index, index, { multiEntry: true });
        db.createObjectStore("daily", { keyPath: "id" }).createIndex(
          "byScope",
          ["scope", "day"],
        );
        db.createObjectStore("metadata");
        const at = Date.parse("2026-06-01T12:00:00Z"),
          id = "dev09-note";
        records.put({
          id,
          byKind: [
            ["note", "2026-06-01", at, id],
            ["", "2026-06-01", at, id],
          ],
          row: {
            id,
            kind: "note",
            schemaVersion: 1,
            revision: 1,
            at,
            day: "2026-06-01",
            zone: "UTC",
            created: at,
            context: {},
            title: "Preserved DEV-09 note",
            body: "Retained source",
            tags: [],
          },
        });
      };
      start.onsuccess = () => {
        start.result.close();
        resolve();
      };
      start.onerror = () => reject(start.error);
    });
  }, database);
  await open(page, "/ar/my-learning/review/cards/");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(
    page.getByRole("heading", { level: 1, name: "بطاقات الاستذكار" }),
  ).toBeVisible();
  for (const width of [320, 399, 599, 600, 601, 849, 850, 851, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 850 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  await page.locator("[data-theme-picker]").selectOption("dark");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await page.locator("[data-theme-picker]").selectOption("contrast");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "contrast");
  const analysis = await new AxeBuilder({ page })
    .include(".rv-content")
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(analysis.violations).toEqual([]);
  await page.goto("/en/my-learning/notes/");
  await expect(page.locator(".pg-list")).toContainText("Preserved DEV-09 note");
  await page.getByRole("link", { name: "New card" }).click();
  await expect(page.locator("[data-source-message]")).toBeVisible();
  await expect(page.getByLabel("Back", { exact: true })).toHaveValue("");
  expect(
    await page.evaluate(
      async (name) =>
        new Promise<{ version: number; pending: number }>((resolve, reject) => {
          const result = indexedDB.open(name);
          result.onerror = () => reject(result.error);
          result.onsuccess = () => {
            const db = result.result;
            const tx = db.transaction("sync-dirty");
            const count = tx.objectStore("sync-dirty").count();
            tx.oncomplete = () => {
              resolve({ version: db.version, pending: count.result });
              db.close();
            };
            tx.onabort = () => {
              db.close();
              reject(tx.error);
            };
          };
        }),
      database,
    ),
  ).toEqual({ version: 5, pending: 0 });
});
