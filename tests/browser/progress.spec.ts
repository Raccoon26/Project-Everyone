import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const base = "/en/my-learning/";
const lesson = "/en/courses/reader-math/units/counting/";
const database = "project-everyone-progress";
async function openStudy(page: Page, path = base) {
  await page.goto(path);
  await expect(page.locator("[data-pg-interactive]")).toBeVisible();
}
async function start(page: Page, filters: Record<string, string>) {
  await page.goto("/en/practice/");
  for (const [field, value] of Object.entries(filters))
    await page.locator(`[data-bank-form] [name=${field}]`).selectOption(value);
  await page.locator("[data-bank-form] [name=count]").fill("1");
  await page.locator("[data-bank-form] [name=seed]").fill("314");
  await page.locator("[data-bank-form] button[type=submit]").click();
  await expect(page.locator("[data-bank-heading]")).toBeFocused();
}
async function confirmSubmit(page: Page) {
  await page.locator("[data-bank-review]").click();
  await page.locator("[data-bank-submit]").click();
  await expect(page.locator("[data-gr-results]")).toBeFocused();
  await expect(page.locator("[data-pg-practice-status]")).toHaveText(
    "Saved to this device.",
  );
}
test("stores an explicit completion, a bookmark and the exact resume path through real IndexedDB", async ({
  page,
  context,
}) => {
  const outside: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1") outside.push(url.hostname);
  });
  await page.goto(lesson);
  const reader = page.locator("[data-progress-reader]");
  await expect(reader).toBeVisible();
  await expect(reader.getByRole("status")).toHaveText("Saved to this device.");
  await reader.getByRole("button", { name: "Mark this unit complete" }).click();
  await expect(reader.getByRole("status")).toHaveText("Saved to this device.");
  await reader.getByRole("button", { name: "Toggle bookmark" }).click();
  await expect(reader.getByRole("status")).toHaveText("Bookmark updated");
  await page.goto("/en/");
  await expect(page.locator("[data-progress-recent]")).toHaveAttribute(
    "href",
    lesson + "?resume=1",
  );
  const reopened = await context.newPage();
  await openStudy(reopened, base + "resume/");
  await expect(reopened.getByText("Complete", { exact: true })).toBeVisible();
  await reopened
    .getByRole("link", { name: "Continue learning" })
    .last()
    .click();
  await expect(reopened).toHaveURL(/units\/counting\/\?resume=1$/u);
  await openStudy(reopened, base + "bookmarks/");
  await expect(reopened.locator(".pg-list")).toContainText("Unit");
  reopened.once("dialog", (dialog) => dialog.accept());
  await reopened
    .locator(".pg-list")
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(reopened.locator(".pg-list")).toContainText(
    "No learning records yet.",
  );
  await reopened.evaluate(async (dbName) => {
    const utc = Date.parse("2026-06-01T12:00:00Z");
    const id = "archived-bookmark";
    const content = { id: "unit:withdrawn-proof", revision: 1 };
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(dbName);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction("records", "readwrite");
        tx.objectStore("records").put({
          id,
          byKind: [["bookmark", "2026-06-01", utc, id]],
          row: {
            id,
            schemaVersion: 1,
            kind: "bookmark",
            revision: 1,
            at: utc,
            day: "2026-06-01",
            zone: "UTC",
            context: {},
            content,
            title: "Archived bookmark",
            tags: [],
          },
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      };
    });
  }, database);
  await openStudy(reopened, base + "bookmarks/");
  await expect(reopened.locator(".pg-list")).toContainText(
    "This revision is unavailable",
  );
  await reopened.getByRole("link", { name: "View the replacement" }).click();
  await expect(reopened).toHaveURL(/\/learn\/recovery\/withdrawn-proof-1\/$/u);
  await expect(reopened.locator("main")).not.toContainText(
    "WITHDRAWN_BODY_SHALL_NOT_RENDER",
  );
  expect(outside).toEqual([]);
});

test("restores fixed choices and exact generated prompt, then saves local evaluation", async ({
  page,
}) => {
  await start(page, { type: "choice", level: "1", mode: "fixed" });
  const options = await page
    .locator("[data-bank-fields] label")
    .allTextContents();
  await page.getByRole("radio", { name: "One third" }).check();
  await expect(page.locator("[data-pg-practice-status]")).toHaveText(
    "Saved to this device.",
  );
  await page.reload();
  await page
    .getByRole("button", { name: "Resume unfinished practice" })
    .click();
  await expect(page.getByRole("radio", { name: "One third" })).toBeChecked();
  expect(
    await page.locator("[data-bank-fields] label").allTextContents(),
  ).toEqual(options);
  await confirmSubmit(page);
  await openStudy(page, base + "grades/");
  await expect(page.locator(".pg-list")).toContainText("Incorrect");
  await expect(page.locator(".pg-list")).toContainText("0 /");
  await start(page, { mode: "generated" });
  const before = await page.locator("[data-bank-prompt]").innerText();
  await expect(page.locator("[data-pg-practice-status]")).toHaveText(
    "Saved to this device.",
  );
  await page.reload();
  await page
    .getByRole("button", { name: "Resume unfinished practice" })
    .click();
  await expect(page.locator("[data-bank-prompt]")).toHaveText(before);
});

test("checkpoints real browser study time and does not count hidden or idle intervals", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-12-14T10:00:00Z") });
  await page.addInitScript(() => {
    document.hasFocus = () => true;
    Object.defineProperty(document, "visibilityState", {
      get: () =>
        document.documentElement?.dataset.testHidden ? "hidden" : "visible",
    });
  });
  await page.goto(lesson);
  await expect(page.locator("[data-progress-status]")).toHaveText(
    "Saved to this device.",
  );
  const milliseconds = () =>
    page.evaluate(
      async (dbName) =>
        new Promise<number>((resolve, reject) => {
          const opening = indexedDB.open(dbName);
          opening.onerror = () => reject(opening.error);
          opening.onsuccess = () => {
            const db = opening.result;
            const request = db
              .transaction("daily")
              .objectStore("daily")
              .getAll();
            request.onerror = () => {
              db.close();
              reject(request.error);
            };
            request.onsuccess = () => {
              const total = (
                request.result as {
                  scope: string;
                  counts: { milliseconds: number };
                }[]
              )
                .filter((row) => row.scope === "")
                .reduce((sum, row) => sum + row.counts.milliseconds, 0);
              db.close();
              resolve(total);
            };
          };
        }),
      database,
    );
  await page.clock.runFor(10_500);
  await expect.poll(milliseconds).toBeGreaterThan(8000);
  const recorded = await milliseconds();
  await page.evaluate(() => {
    document.documentElement.dataset.testHidden = "true";
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.runFor(100_000);
  expect(await milliseconds()).toBe(recorded);
  await page.evaluate(() => {
    delete document.documentElement.dataset.testHidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.runFor(10_500);
  expect(await milliseconds()).toBe(recorded);
});

test("preserves partial scores and writes a separate regional regrading event", async ({
  page,
}) => {
  await start(page, { type: "matrix", mode: "fixed" });
  await page.getByLabel("First cell").fill("4");
  await confirmSubmit(page);
  await openStudy(page, base + "grades/");
  await expect(page.locator(".pg-list")).toContainText("Partially correct");
  await start(page, { type: "multiple", level: "5", mode: "fixed" });
  await page
    .getByRole("checkbox", { name: "Three positions are recorded" })
    .check();
  await confirmSubmit(page);
  await page.locator("[data-gr-summary] ol button").first().click();
  const alternate = page.getByLabel("Evaluation history");
  await expect(alternate.locator("option")).not.toHaveCount(1);
  await alternate.selectOption({ index: 1 });
  await page.getByRole("button", { name: "Evaluation history" }).click();
  await expect(page.locator("[data-pg-practice-status]")).toHaveText(
    "Saved to this device.",
  );
  await openStudy(page, base + "grades/");
  const detail = page.locator(".pg-list > li").first().locator("details");
  await detail.locator("summary").click();
  await expect(detail.locator("p")).toHaveCount(4);
});

test("protects simultaneous notes, merges backups and clears local data with confirmation", async ({
  page,
  context,
}) => {
  await openStudy(page, base + "notes/");
  await page.locator("[data-pg-editor] > summary").click();
  await page.getByLabel("Title", { exact: true }).fill("Revision note");
  await page.getByLabel("Note text").fill("First draft in this browser");
  await expect(page.locator(".pg-list")).toContainText(
    "First draft in this browser",
  );
  const other = await context.newPage();
  await openStudy(other, base + "notes/");
  await other
    .locator(".pg-list")
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  await page.getByLabel("Note text").fill("Updated from the first tab");
  await expect(page.locator(".pg-list")).toContainText(
    "Updated from the first tab",
  );
  await other.getByLabel("Note text").fill("Draft from the other tab");
  await expect(other.getByRole("status")).toContainText("different revision");
  await expect(other.getByLabel("Note text")).toHaveValue(
    "Draft from the other tab",
  );
  await openStudy(page, base + "data/");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download JSON backup" }).click();
  const path = await (await download).path();
  await page.locator("input[type=file]").setInputFiles(path);
  await page.getByRole("button", { name: "Preview backup" }).click();
  await expect(page.locator("[data-pg-preview-info]")).toContainText(
    "Records in the backup",
  );
  await page
    .getByRole("button", { name: "Merge with current records" })
    .click();
  await expect(page.locator("[data-pg-preview-info]")).toContainText(
    "Records added · 0",
  );
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Delete all learning data", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Learning data updated");
  await openStudy(page, base + "notes/");
  await expect(page.locator(".pg-list")).toContainText(
    "No learning records yet.",
  );
});

test("renders potentially executable local note text literally after reopening", async ({
  page,
}) => {
  const payload =
    '<img src="/dev23-xss-marker" onerror="document.body.dataset.dev23Injected=1">';
  const requests: string[] = [];
  page.on("request", (request) =>
    requests.push(new URL(request.url()).pathname),
  );
  await openStudy(page, base + "notes/");
  await page.locator("[data-pg-editor] > summary").click();
  await page.getByLabel("Title", { exact: true }).fill("DEV-23 synthetic note");
  await page.getByLabel("Note text").fill(payload);
  await expect(page.locator(".pg-list")).toContainText(payload);
  await page.reload();
  await expect(page.locator(".pg-list")).toContainText(payload);
  await expect(
    page.locator('.pg-list img[src="/dev23-xss-marker"]'),
  ).toHaveCount(0);
  expect(
    await page.locator("body").getAttribute("data-dev23-injected"),
  ).toBeNull();
  expect(requests).not.toContain("/dev23-xss-marker");
});

test("migrates a valid previous IndexedDB schema and retains the note and index", async ({
  page,
}) => {
  await page.goto("/en/subjects/");
  await page.evaluate(async (dbName) => {
    const at = Date.parse("2026-06-01T12:00:00Z");
    await new Promise<void>((resolve, reject) => {
      const db = indexedDB.open(dbName, 1);
      db.onupgradeneeded = () =>
        db.result.createObjectStore("records", { keyPath: "id" }).put({
          schemaVersion: 1,
          id: "migration-note-test",
          revision: 1,
          at,
          day: "2026-06-01",
          zone: "UTC",
          context: {},
          kind: "note",
          title: "Migrated note",
          body: "original-lookup-word",
          tags: [],
          created: at,
        });
      db.onsuccess = () => {
        db.result.close();
        resolve();
      };
      db.onerror = () => reject(db.error);
    });
  }, database);
  await openStudy(page, base + "notes/");
  await expect(page.locator(".pg-list")).toContainText("Migrated note");
  await page
    .getByRole("searchbox", { name: "Search records by word" })
    .fill("original-lookup-word");
  await page
    .locator("[data-pg-filter]")
    .getByRole("button", { name: "Search" })
    .click();
  await expect(page.locator(".pg-list")).toContainText("Migrated note");
});

test("rejects a corrupt migration without deleting version 1 data", async ({
  page,
}) => {
  await page.goto("/en/subjects/");
  await page.evaluate(async (dbName) => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(dbName, 1);
      open.onupgradeneeded = () =>
        open.result
          .createObjectStore("records", { keyPath: "id" })
          .put({ id: "fixture-invalid", schemaVersion: 99 });
      open.onsuccess = () => {
        open.result.close();
        resolve();
      };
      open.onerror = () => reject(open.error);
    });
  }, database);
  await openStudy(page, base);
  await expect(page.getByRole("status")).toContainText("Temporary session");
  const original = await page.evaluate(
    async (dbName) =>
      new Promise<number>((resolve, reject) => {
        const request = indexedDB.open(dbName);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const version = db.version;
          db.close();
          resolve(version);
        };
      }),
    database,
  );
  expect(original).toBe(1);
});

test("shows quota errors and does not claim a committed note", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (value?.row?.kind === "note")
        throw new DOMException("Fixture quota limit", "QuotaExceededError");
      return original.call(this, value, key);
    };
  });
  await openStudy(page, base + "notes/");
  await page.locator("[data-pg-editor] > summary").click();
  await page.getByLabel("Title", { exact: true }).fill("Unsaved note");
  await page.getByLabel("Note text").fill("Keep the text available");
  await expect(page.getByRole("status")).toContainText("could not be saved");
  await expect(page.getByLabel("Note text")).toHaveValue(
    "Keep the text available",
  );
  await expect(page.locator(".pg-list")).not.toContainText("Unsaved note");
});

test("shows true empty statistics and stays usable across breakpoints, zoom, RTL and dark theme", async ({
  page,
}) => {
  await openStudy(page, base + "statistics/");
  await expect(page.getByText("Correct answer rate")).toBeVisible();
  await expect(page.getByText("—").first()).toBeVisible();
  for (const width of [
    320, 390, 599, 600, 601, 768, 849, 850, 851, 1024, 1440, 1920,
  ]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 850 });
  await openStudy(page, "/ar/my-learning/calendar/");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await page.locator("[data-theme-picker]").selectOption("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const result = await new AxeBuilder({ page })
    .include(".pg-content")
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(result.violations).toEqual([]);
});
