import { expect, test } from "@playwright/test";
import { readyOffline, reviewProxy } from "./offline-support.ts";

test("upgrades the previous device database without clearing v4 notes or the sync journal", async ({
  page,
}) => {
  await page.goto("/offline-catalog.json");
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open("project-everyone-progress", 4);
      opening.onupgradeneeded = () => {
        const database = opening.result;
        const records = database.createObjectStore("records", {
          keyPath: "id",
        });
        const id = "note:version-four";
        const at = Date.UTC(2026, 4, 1);
        records.put({
          id,
          row: {
            id,
            kind: "note",
            schemaVersion: 1,
            revision: 1,
            at,
            zone: "UTC",
            day: "2026-05-01",
            context: {},
            title: "Version four",
            body: "Existing device note",
            tags: [],
            created: at,
          },
          byKind: [["note", "2026-05-01", at, id]],
        });
        const daily = database.createObjectStore("daily", { keyPath: "id" });
        daily.createIndex("byScope", ["scope", "day"]);
        database.createObjectStore("metadata");
        const dirty = database.createObjectStore("sync-dirty", {
          keyPath: "sequence",
          autoIncrement: true,
        });
        dirty.createIndex("id", "id", { unique: true });
        dirty.add({ id });
      };
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    db.close();
  });
  await page.goto("/en/my-learning/notes/");
  await expect(page.locator(".pg-list")).toContainText("Existing device note");
  expect(
    await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const opening = indexedDB.open("project-everyone-progress");
          opening.onerror = () => reject(opening.error);
          opening.onsuccess = () => {
            const database = opening.result;
            const version = database.version;
            const staging = database.objectStoreNames.contains("backup-work");
            const dirty = database
              .transaction("sync-dirty")
              .objectStore("sync-dirty")
              .count();
            dirty.onsuccess = () => {
              resolve({ version, staging, dirty: dirty.result });
              database.close();
            };
            dirty.onerror = () => {
              reject(dirty.error);
              database.close();
            };
          };
        }),
    ),
  ).toEqual({ version: 5, staging: true, dirty: 1 });
});

test("keeps the old shell when an update fails and waits for explicit adoption in multiple tabs", async ({
  page,
  context,
  baseURL,
  request,
}) => {
  test.setTimeout(75_000);
  const worker = await (await request.get("/service-worker.js")).text();
  const initial = /"version":"([a-f0-9]{24})"/u.exec(worker)?.[1];
  expect(initial).toBeTruthy();
  const updated = initial === "a".repeat(24) ? "b".repeat(24) : "a".repeat(24);
  const delayedTabRemoval = `
    const matchWindows = clients.matchAll.bind(clients);
    let previousWindows = [];
    let staleReads = 2;
    clients.matchAll = async (options) => {
      const windows = await matchWindows(options);
      if (options?.type !== "window") return windows;
      if (windows.length > 1) previousWindows = windows;
      if (windows.length === 1 && previousWindows.length > 1 && staleReads > 0) {
        staleReads--;
        return previousWindows;
      }
      return windows;
    };
  `;
  let generation = 0;
  let breakAssets = false;
  const proxy = await reviewProxy(baseURL!, (req, res) => {
    if (req.url === "/service-worker.js") {
      res.writeHead(200, {
        "Content-Type": "text/javascript",
        "Cache-Control": "no-store",
      });
      res.end(
        generation
          ? worker.replace(initial!, updated) + delayedTabRemoval
          : worker,
      );
      return true;
    }
    const isStatic = req.headers["x-pe-offline-static"] === "1";
    if (isStatic && breakAssets) {
      res.writeHead(503).end();
      return true;
    }
    return false;
  });
  const url = proxy.origin + "/en/offline/";
  const shells = () =>
    page.evaluate(async () =>
      (await caches.keys()).filter((name) => name.startsWith("pe15-shell-")),
    );
  try {
    await readyOffline(page, url);
    const other = await context.newPage();
    await readyOffline(other, url);
    await other.evaluate(() => {
      document.body.dataset.oldTab = "active";
    });
    generation = 1;
    breakAssets = true;
    await page.locator("[data-offline-check]").click();
    await expect(page.locator("[data-offline-status]")).toContainText(
      "Integrity check failed",
      { timeout: 15_000 },
    );
    expect(await shells()).toEqual(["pe15-shell-" + initial]);
    breakAssets = false;
    await page.locator("[data-offline-check]").click();
    await expect(page.locator("[data-offline-apply]")).toBeVisible({
      timeout: 30_000,
    });
    await expect(other.locator("body")).toHaveAttribute(
      "data-old-tab",
      "active",
    );
    await page.locator("[data-offline-apply]").click();
    await expect(page.locator("[data-offline-apply]")).toBeHidden();
    await expect(other.locator("body")).toHaveAttribute(
      "data-old-tab",
      "active",
    );
    expect(await shells()).toHaveLength(2);
    await page.locator("[data-offline-prune]").click();
    await expect(page.locator("[data-offline-status]")).toContainText(
      "Close other study tabs",
    );
    await other.close();
    await page.locator("[data-offline-prune]").click();
    await expect.poll(shells).toEqual(["pe15-shell-" + updated]);
  } finally {
    await proxy.close();
  }
});

test("renders Japanese review copy and an RTL offline shell without horizontal overflow", async ({
  page,
  context,
}) => {
  await readyOffline(page, "/ja/offline/");
  await expect(
    page.getByRole("heading", { name: "オフライン学習", exact: true }),
  ).toBeVisible();
  await context.setOffline(true);
  await page.setViewportSize({ width: 320, height: 640 });
  await readyOffline(page, "/ar/offline/");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("reports low storage for a pack, then permits retry and deletion without touching notes", async ({
  page,
  context,
  request,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Chromium DevTools can set an origin quota for this test",
  );
  test.setTimeout(70_000);
  await readyOffline(page);
  await page.goto("/en/my-learning/notes/");
  await page.locator("[data-pg-editor] > summary").click();
  await page.getByLabel("Title", { exact: true }).fill("Quota boundary");
  await page
    .getByLabel("Note text")
    .fill("This note survives download cleanup");
  await expect(page.locator(".pg-list")).toContainText(
    "This note survives download cleanup",
  );
  await readyOffline(page);
  const catalog = await (await request.get("/offline-catalog.json")).json();
  const pack = catalog.packs.find(
    ({ path }: { path: string }) => path === "/en/practice/",
  );
  const item = page.locator(`[data-pack-id="${pack.id}"]`);
  const protocol = await context.newCDPSession(page);
  const origin = new URL(page.url()).origin;
  const { usage } = await protocol.send("Storage.getUsageAndQuota", { origin });
  await protocol.send("Storage.overrideQuotaForOrigin", {
    origin,
    quotaSize: Math.ceil(usage) + 32_768,
  });
  await item.getByRole("button", { name: "Download", exact: true }).click();
  await expect(page.locator("[data-offline-status]")).toContainText(
    "Storage space is insufficient",
    { timeout: 20_000 },
  );
  await protocol.send("Storage.overrideQuotaForOrigin", { origin });
  await expect(
    item.getByRole("link", { name: "Open saved material" }),
  ).toHaveCount(0);
  await item
    .getByRole("button", { name: /^(Download|Retry|Resume)$/u })
    .click();
  await expect(
    item.getByRole("link", { name: "Open saved material" }),
  ).toBeVisible({ timeout: 30_000 });
  await item.getByRole("checkbox", { name: /Remove download/u }).check();
  await page.locator("[data-offline-remove]").click();
  await expect(
    item.getByRole("button", { name: "Download", exact: true }),
  ).toBeVisible();
  await page.goto("/en/my-learning/notes/");
  await expect(page.locator(".pg-list")).toContainText(
    "This note survives download cleanup",
  );
});

test("keeps downloaded course and rubric shards available offline and repairs cache damage", async ({
  page,
  baseURL,
  request,
}) => {
  test.setTimeout(90_000);
  let disconnected = false;
  let pausePath = "";
  let held = false;
  const proxy = await reviewProxy(baseURL!, (req, res) => {
    if (
      pausePath &&
      req.url === pausePath &&
      req.headers["x-pe-offline-static"] === "1"
    ) {
      held = true;
      return true;
    }
    if (!disconnected) return false;
    res.destroy();
    return true;
  });
  try {
    const catalogue = await (await request.get("/offline-catalog.json")).json();
    const textbook =
      catalogue.packs.find(
        ({ path }: { path: string }) =>
          path === "/en/courses/reader-mathematics/textbook/",
      ) ??
      catalogue.packs.find(
        ({ path, kind }: { path: string; kind: string }) =>
          path.startsWith("/en/") && kind === "textbook",
      );
    const practice = catalogue.packs.find(
      ({ path }: { path: string }) => path === "/en/practice/",
    );
    expect(textbook).toBeTruthy();
    expect(practice).toBeTruthy();
    const manifest = await (await request.get(textbook.pathToManifest)).json();
    const practiceManifest = await (
      await request.get(practice.pathToManifest)
    ).json();
    await readyOffline(page, proxy.origin + "/en/offline/");
    await expect(page.getByText("Synthetic review materials")).toBeVisible();
    const pausedCourse = page.locator(`[data-pack-id="${textbook.id}"]`);
    pausePath = manifest.files[1].path;
    await pausedCourse
      .getByRole("button", { name: "Download", exact: true })
      .click();
    await expect.poll(() => held, { timeout: 15_000 }).toBe(true);
    await pausedCourse
      .getByRole("button", { name: "Pause", exact: true })
      .click();
    await expect(
      pausedCourse.getByRole("button", { name: "Resume", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        async () => (await (await caches.open("pe15-content")).keys()).length,
      ),
    ).toBeGreaterThan(0);
    pausePath = "";
    await readyOffline(page, proxy.origin + "/en/offline/");
    for (const entry of [textbook, practice]) {
      const item = page.locator(`[data-pack-id="${entry.id}"]`);
      await item.getByRole("button", { name: /^(Download|Resume)$/u }).click();
      await expect(
        item.getByRole("link", { name: "Open saved material" }),
      ).toHaveAttribute("href", entry.path, { timeout: 30_000 });
    }
    const shards = [...manifest.files, ...practiceManifest.files];
    const unique = new Set(
      shards.map(({ sha256 }: { sha256: string }) => sha256),
    );
    expect(unique.size).toBeLessThan(shards.length);
    expect(
      await page.evaluate(
        async () => (await (await caches.open("pe15-content")).keys()).length,
      ),
    ).toBe(unique.size);
    const selected = manifest.files.find(
      ({ path }: { path: string }) => path === textbook.path,
    );
    await page.evaluate(async (hash) => {
      const cache = await caches.open("pe15-content");
      await cache.put("/__pe15/content/" + hash, new Response("damaged bytes"));
    }, selected.sha256);
    disconnected = true;
    await page.goto(proxy.origin + "/en/courses/not-downloaded/");
    await expect(page.locator("[data-offline-missing]")).toBeVisible();
    await page.goto(proxy.origin + textbook.path);
    await expect(page.locator("[data-offline-missing]")).toBeVisible();
    disconnected = false;
    await readyOffline(page, proxy.origin + "/en/offline/");
    const course = page.locator(`[data-pack-id="${textbook.id}"]`);
    await course.getByRole("button", { name: "Verify saved files" }).click();
    await expect(
      course.getByRole("button", { name: "Verify saved files" }),
    ).toBeEnabled({ timeout: 30_000 });
    disconnected = true;
    await page.goto(proxy.origin + textbook.path);
    await expect(page.locator("[data-offline-material]")).toContainText(
      textbook.title,
    );
    await page.goto(proxy.origin + practice.path);
    await page.locator("[data-bank-form] [name=type]").selectOption("proof");
    await page.locator("[data-bank-form] [name=count]").fill("1");
    await page.locator("[data-bank-form] [name=seed]").fill("314");
    await page.locator("[data-bank-form] button[type=submit]").click();
    await expect(page.locator("[data-bank-heading]")).toBeFocused();
    await page
      .getByRole("button", { name: "Study solution or rubric" })
      .click();
    await expect(page.locator("[data-gr-feedback]")).toContainText(
      "Self-review criteria",
    );
    await expect(page.locator("[data-gr-feedback]")).toContainText(
      "Explain the contradiction",
    );
    expect(
      practiceManifest.files.some(({ path }: { path: string }) =>
        /\/grading-bank\/feedback\/\d+-ja\/$/u.test(path),
      ),
    ).toBe(true);
    await page.goto(
      proxy.origin +
        practice.path +
        "?item=question%3Adev08-1&revision=1&language=ja&translation=translation%3Adev22-fixture-fraction-ja%401",
    );
    await expect(page.locator("[data-bank-heading]")).toHaveText(
      "二つの分数を比べる",
    );
    await page.getByRole("radio", { name: "2分の1" }).check();
    await page.locator("[data-gr-check]").click();
    await expect(page.locator("[data-gr-feedback]")).toHaveAttribute(
      "data-gr-translation",
      "translation:dev22-fixture-fraction-feedback-ja@1",
    );
    await page.locator("[data-bank-review]").click();
    await page.locator("[data-bank-submit]").click();
    await expect(page.locator("[data-pg-practice-status]")).toHaveText(
      "Saved to this device.",
    );
    disconnected = false;
    await page.goto(proxy.origin + "/en/my-learning/grades/");
    await expect(page.locator(".pg-list")).toContainText("Correct");
  } finally {
    await proxy.close();
  }
});

test("exports and atomically restores a browser archive with explicit confirmation", async ({
  page,
  context,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(globalThis, "showSaveFilePicker", {
      value: undefined,
    }),
  );
  await readyOffline(page);
  await page.goto("/en/my-learning/notes/");
  await page.locator("[data-pg-editor] > summary").click();
  await page.getByLabel("Title", { exact: true }).fill("Browser archive");
  await page.getByLabel("Note text").fill("Round-trip note");
  await expect(page.locator(".pg-list")).toContainText("Round-trip note");
  await context.setOffline(true);
  await page.goto("/en/offline/");
  await page.locator("[data-archive-prepare]").click();
  await expect(page.locator("[data-archive-save]")).toBeEnabled();
  const download = page.waitForEvent("download");
  await page.locator("[data-archive-save]").click();
  const path = await (await download).path();
  await page.locator("[data-archive-file]").setInputFiles(path!);
  await page.locator("[data-archive-stage]").click();
  await expect(page.locator("[data-archive-preview]")).toBeEnabled();
  await page.reload();
  await expect(page.locator("[data-archive-preview]")).toBeDisabled();
  await page.locator("[data-archive-file]").setInputFiles(path!);
  await page.locator("[data-archive-stage]").click();
  await expect(page.locator("[data-archive-preview]")).toBeEnabled();
  await page.locator("[data-archive-preview]").click();
  await expect(page.locator("[data-archive-preview-result]")).toHaveText(
    "Records 2 · Duplicates 2 · Conflicts 0 · Unavailable references 0",
  );
  await page.locator("[data-archive-replace]").check();
  await page.locator("[data-archive-preview]").click();
  await expect(page.locator("[data-archive-preview-result]")).toContainText(
    "Duplicates 0",
  );
  const restoreStore = await page.evaluateHandle(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === "records")
        throw new DOMException("Test disk full", "QuotaExceededError");
      return original.call(this, value, key);
    };
    return () => {
      IDBObjectStore.prototype.put = original;
    };
  });
  page.once("dialog", (dialog) => void dialog.accept());
  await page.locator("[data-archive-commit]").click();
  await expect(page.locator("[data-archive-status]")).toContainText(
    "Storage space is insufficient",
  );
  await restoreStore.evaluate((restore) => restore());
  const bodies = await page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const opening = indexedDB.open("project-everyone-progress");
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const db = opening.result;
          const reading = db
            .transaction("records")
            .objectStore("records")
            .getAll();
          reading.onsuccess = () => {
            resolve(reading.result.map(({ row }) => row.body).filter(Boolean));
            db.close();
          };
          reading.onerror = () => {
            reject(reading.error);
            db.close();
          };
        };
      }),
  );
  expect(bodies).toContain("Round-trip note");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.locator("[data-archive-commit]").click();
  await expect(page.locator("[data-archive-status]")).toContainText(
    "Restore completed",
  );
  await page.goto("/en/my-learning/notes/");
  await expect(page.locator(".pg-list")).toContainText("Round-trip note");
});
