import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const origin = "/en/my-learning/planning/";
const status = "[data-pl-status]";
const output = "[data-pl-output]";
const form = "[data-pl-blueprint]";
const session = ".pl-panel";
const startText = "Start assessment";
const accept = (page: Page) => page.once("dialog", (dialog) => dialog.accept());
const show = async (page: Page, suffix = "") => {
  await page.goto(origin + suffix);
  await expect(page.locator("[data-pl-app]")).toBeVisible({ timeout: 15000 });
};
async function prepare(
  page: Page,
  options: {
    count: number;
    title: string;
    diagnostic?: boolean;
    fixed?: boolean;
    elapsed?: "end";
    type?: string;
    level?: string;
  },
) {
  await show(page, options.diagnostic ? "diagnostic/" : "exams/");
  const builder = page.locator(form);
  await builder.locator("[name=title]").fill(options.title);
  await builder.locator("[name=count]").fill(String(options.count));
  if (options.fixed) await builder.locator("[name=mode]").selectOption("fixed");
  if (options.type)
    await builder.locator("[name=type]").selectOption(options.type);
  if (options.level)
    await builder.locator("[name=level]").selectOption(options.level);
  if (options.elapsed) {
    await builder.locator("[name=minutes]").fill("1");
    await builder.locator("[name=end]").check();
  }
  await builder.locator("[name=choices]").check();
  await builder.getByRole("button", { name: startText }).click();
}
async function begin(page: Page, count: number) {
  const section = page.locator(output);
  await expect(
    section.getByRole("heading", {
      name: `Prepared question count · ${count} / ${count}`,
    }),
  ).toBeVisible({ timeout: 15000 });
  await section.getByRole("button", { name: startText, exact: true }).click();
  await expect(
    page.locator(session).getByRole("heading", { level: 3 }),
  ).toBeFocused();
}

test("preserves actual mock responses and choice order across reload, seals them and regrades through DEV-08", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (request) =>
    requests.push(new URL(request.url()).pathname),
  );
  await prepare(page, {
    count: 1,
    title: "Fractions mock",
    fixed: true,
    type: "choice",
    level: "1",
  });
  await begin(page, 1);
  const choices = page.locator(session).getByRole("radio");
  const order = await choices.evaluateAll((radios) =>
    radios.map((radio) => (radio as HTMLInputElement).value),
  );
  expect(order.length).toBeGreaterThan(1);
  await choices.first().check();
  await expect(page.locator(status)).toHaveText("Saved to this device.");
  await expect(page.locator(".pl-panel progress")).toHaveJSProperty("value", 1);
  await page.reload();
  await expect(choices.first()).toBeChecked();
  expect(
    await choices.evaluateAll((radios) =>
      radios.map((radio) => (radio as HTMLInputElement).value),
    ),
  ).toEqual(order);
  expect(
    requests.some(
      (path) =>
        path.startsWith("/grading-bank/") || /\/grading-\d+\.json$/u.test(path),
    ),
  ).toBe(false);
  accept(page);
  await page
    .getByRole("button", { name: "Submit answers", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Retry grading", exact: true })
    .click();
  await expect(page).toHaveURL(/\/results\//u);
  await expect(
    page.locator(output).getByRole("heading", { name: "Fractions mock" }),
  ).toBeVisible({ timeout: 15000 });
  await expect(page.locator(output)).toContainText("question:");
  await expect(page.locator(output)).toContainText("grading-contract:");
  await page
    .locator(output)
    .getByRole("button", { name: /regrade/i })
    .click();
  await expect(
    page.locator(output).getByRole("heading", { name: "Fractions mock" }),
  ).toBeVisible();
});

test("creates a plan, previews changes, preserves a locked completed task and renders the calendar", async ({
  page,
}) => {
  await show(page);
  const plan = page.locator("[data-pl-plan]");
  await plan.locator("[name=title]").fill("Long-term independent plan");
  await plan.locator("[name=discipline]").selectOption("discipline:23");
  const target = await plan.locator("[name=target]").inputValue();
  await plan
    .locator("[name=target]")
    .fill(String(Number(target.slice(0, 4)) + 2) + target.slice(4));
  await plan.locator("[name=targetLevel]").selectOption("9");
  await plan.getByRole("button", { name: "Save", exact: true }).click();
  const task = page.locator("[data-pl-task]");
  await expect(task).toBeVisible();
  await task.locator("[name=title]").fill("A locked local activity");
  await task.locator("[name=locked]").check();
  await task
    .getByRole("button", { name: "Add personal task", exact: true })
    .click();
  const article = page
    .locator(output)
    .getByRole("article")
    .filter({ hasText: "A locked local activity" });
  await article
    .getByRole("button", { name: "Mark task complete", exact: true })
    .click();
  await expect(article).toContainText("Completed");
  await page
    .getByRole("button", { name: "Preview schedule changes", exact: true })
    .click();
  await expect(page.locator("[data-pl-preview]")).toContainText(
    "A locked local activity",
  );
  await page
    .locator(output)
    .getByRole("link", { name: /calendar/i })
    .click();
  await expect(article).toContainText("Completed");
  await page.locator("[data-pl-period]").selectOption("31");
  await expect(article).toContainText("Completed");
  const issues = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    issues.violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map((node) => node.target),
    })),
  ).toEqual([]);
});

test("lets verified local work survive in a second tab and flags offline without external requests", async ({
  page,
  context,
}) => {
  const external = new Set<string>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1") external.add(url.origin);
  });
  await show(page, "diagnostic/");
  const level = page.locator("[data-pl-level]");
  await level.locator("[name=level]").selectOption("8");
  await level.getByRole("button", { name: "Save my selected level" }).click();
  await expect(page.locator(status)).toHaveText("Saved to this device.");
  const other = await context.newPage();
  await show(other, "diagnostic/");
  await other.locator("[data-pl-evidence]").click();
  await expect(other.locator(output)).toContainText("8");
  await context.setOffline(true);
  await expect(page.locator("[data-pl-offline]")).toBeVisible();
  await level.locator("[name=level]").selectOption("9");
  await level.getByRole("button", { name: "Save my selected level" }).click();
  await expect(page.locator(status)).toHaveText("Saved to this device.");
  expect([...external]).toEqual([]);
});

for (const count of [20, 50, 100])
  test(`starts and scores a real ${count}-item exam in Chromium`, async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== "chromium",
      "The mixed-size matrix runs once in Chromium.",
    );
    test.setTimeout(95000);
    await prepare(page, { count, title: `Mixed ${count}` });
    await begin(page, count);
    await page.locator(session).getByRole("radio").first().check();
    await expect(page.locator(status)).toHaveText("Saved to this device.");
    await expect(page.locator(".pl-steps button")).toHaveCount(count);
    await page.locator(".pl-steps button").last().click();
    await expect(
      page.locator(session).getByRole("heading", { level: 3 }),
    ).toHaveText(new RegExp(`^${count} / ${count} ·`));
    accept(page);
    await page
      .getByRole("button", { name: "Submit answers", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Retry grading", exact: true })
      .click();
    await expect(page).toHaveURL(/\/results\//u, { timeout: 55000 });
    const report = page.getByRole("table", {
      name: "Score report",
      exact: true,
    });
    await expect(report.locator("tbody tr")).toHaveCount(count);
    await expect(report.locator("tbody tr").first()).toContainText(
      /Correct|Incorrect/i,
    );
  });

test("closes an expired sitting without grading according to the chosen policy", async ({
  page,
}) => {
  await page.clock.install();
  await prepare(page, {
    count: 1,
    title: "Timed close",
    fixed: true,
    type: "choice",
    level: "1",
    elapsed: "end",
  });
  await begin(page, 1);
  await page.clock.fastForward(65_000);
  await expect(page.locator(output)).toContainText("Time expired");
  await expect(page.getByRole("button", { name: "Retry grading" })).toHaveCount(
    0,
  );
});

test("runs an adaptive diagnostic and reports insufficient independent evidence", async ({
  page,
}) => {
  await prepare(page, {
    count: 2,
    title: "Diagnostic evidence",
    fixed: true,
    diagnostic: true,
  });
  await begin(page, 2);
  const answer = page.getByRole("button", {
    name: "Record this diagnostic answer",
  });
  await answer.click();
  await expect(
    page.locator(session).getByRole("heading", { level: 3 }),
  ).toHaveText(/^2 \/ 2 · /u);
  await answer.click();
  await page
    .getByRole("button", { name: "Retry grading", exact: true })
    .click();
  await expect(page.locator(output)).toContainText("Assessment unavailable");
  await expect(
    page.getByRole("table", { name: "Score report" }).locator("tbody tr"),
  ).toHaveCount(2);
});

test("keeps RTL controls visible at mobile width and in dark mode", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/ar/my-learning/planning/exams/");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(
    page.getByRole("heading", { level: 1, name: "التقييمات على الجهاز" }),
  ).toBeVisible();
  const builder = page.locator(form);
  await expect(builder).toBeVisible();
  await builder
    .locator("[name=title]")
    .fill("اختبار تجريبي طويل للتأكد من دعم الكتابة من اليمين إلى اليسار");
  await builder.locator("[name=title]").press("Tab");
  await expect(builder.locator("[name=purpose]")).toBeFocused();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  expect(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--color-background")
        .trim(),
    ),
  ).toBe("#151c25");
});

test("reuses one verified shared passage for both archive questions", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "The shared-asset transfer is checked once in Chromium.",
  );
  const shared: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/question-bank/items/shared-")) shared.push(path);
  });
  await prepare(page, { count: 26, title: "Archive assessment", fixed: true });
  await page
    .locator(output)
    .getByRole("button", { name: startText, exact: true })
    .click();
  await expect(
    page.locator(session).getByRole("heading", { level: 3 }),
  ).toBeFocused();
  const entries = await page.evaluate(
    () =>
      new Promise<
        { key: { id: string }; stimulus?: { id: string; revision: number } }[]
      >((resolve, reject) => {
        const id = new URL(location.href).searchParams.get("session");
        const opening = indexedDB.open("project-everyone-progress");
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const db = opening.result;
          const request = db
            .transaction("records", "readonly")
            .objectStore("records")
            .get("exam:" + id);
          request.onerror = () => {
            db.close();
            reject(request.error);
          };
          request.onsuccess = () => {
            db.close();
            resolve(request.result.row.entries);
          };
        };
      }),
  );
  const positions = entries.flatMap((entry, index) =>
    entry.stimulus?.id === "question-stimulus:dev08-archive" ? [index] : [],
  );
  expect(positions).toHaveLength(2);
  expect(entries[positions[0]!]!.stimulus).toEqual(
    entries[positions[1]!]!.stimulus,
  );
  for (const position of positions) {
    await page.locator(".pl-steps button").nth(position).click();
    const title = entries[position]!.key.id.endsWith("archive-second")
      ? "Archive reading"
      : "Archive chronology";
    await expect(
      page.locator(session).getByRole("heading", { level: 3 }),
    ).toHaveText(`${position + 1} / ${entries.length} · ${title}`);
  }
  expect(shared).toHaveLength(1);
});

test("binds a synthetic regional examination to its exact curriculum and grading policy", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "The exact synthetic regional policy is checked once in Chromium.",
  );
  await show(page, "exams/");
  const builder = page.locator(form);
  await builder.locator("[name=title]").fill("Synthetic Japan policy");
  await builder.locator("[name=count]").fill("1");
  await builder.locator("[name=country]").fill("JP");
  await builder
    .locator("[name=curriculum]")
    .fill("curriculum:dev08-regional@1");
  await builder.locator("[name=exam]").fill("exam-framework:dev08-regional@1");
  await builder.getByRole("button", { name: startText, exact: true }).click();
  await begin(page, 1);
  await page.locator(session).getByRole("checkbox").first().check();
  await expect(page.locator(status)).toHaveText("Saved to this device.");
  accept(page);
  await page
    .getByRole("button", { name: "Submit answers", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Retry grading", exact: true })
    .click();
  await expect(page.getByRole("table", { name: "Score report" })).toContainText(
    "grading-contract:dev08-jp-sample@1",
  );
});
