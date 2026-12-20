import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { consentKey, diagnosticKey } from "../../apps/web/src/beta/state.ts";

test("device beta consent, minimized error export and cross-tab withdrawal preserve guest learning", async ({
  page,
  context,
}) => {
  const requests: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" || new URL(req.url()).hostname !== "127.0.0.1")
      requests.push(req.url());
  });
  await page.goto("/en/settings/");
  const panel = page.locator("[data-beta-panel]");
  await expect(
    panel.getByText("Not participating", { exact: false }),
  ).toBeVisible();
  const event = () =>
    page.evaluate(() =>
      window.dispatchEvent(
        new ErrorEvent("error", {
          message: "student@example.invalid secret-token",
          filename: "https://invalid.example/private?answer=secret",
        }),
      ),
    );
  await event();
  expect(
    await page.evaluate((key) => localStorage.getItem(key), diagnosticKey),
  ).toBeNull();
  await panel.getByLabel("Participate in the beta on this device").check();
  await panel.getByRole("button", { name: "Save beta preferences" }).click();
  await event();
  expect(
    await page.evaluate((key) => localStorage.getItem(key), diagnosticKey),
  ).toBeNull();
  await panel
    .getByLabel("Keep optional diagnostic records on this device")
    .check();
  await panel.getByRole("button", { name: "Save beta preferences" }).click();
  await event();
  await event();
  await context.setOffline(true);
  await panel
    .getByRole("button", { name: "Record an accessibility issue" })
    .click();
  await expect(panel.locator("[data-beta-count]")).toHaveText("3");
  await context.setOffline(false);
  const payload = await page.evaluate(
    (key) => localStorage.getItem(key),
    diagnosticKey,
  );
  expect(payload).toContain("rendering:unexpected");
  expect(payload).not.toMatch(
    /student@example|secret-token|invalid.example|answer=secret/u,
  );
  const exported = page.waitForEvent("download");
  await panel
    .getByRole("button", { name: "Export diagnostic records" })
    .click();
  expect((await exported).suggestedFilename()).toBe(
    "project-everyone-beta-diagnostics.json",
  );
  const other = await context.newPage();
  await other.goto("/en/settings/");
  await expect(other.locator("[data-beta-state]")).toContainText(
    "Participating",
  );
  await other.locator("[data-beta-withdraw]").click();
  await expect(panel.locator("[data-beta-state]")).toContainText(
    "Not participating",
  );
  await event();
  expect(
    await page.evaluate((key) => localStorage.getItem(key), diagnosticKey),
  ).toBeNull();
  expect(
    await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!).diagnostics,
      consentKey,
    ),
  ).toBe(false);
  await page.goto("/en/subjects/");
  await expect(page.locator("h1")).toBeVisible();
  expect(requests).toEqual([]);
});

test("beta settings are keyboard accessible, translated and responsive", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/en/settings/");
  const panel = page.locator("[data-beta-panel]");
  await panel.getByLabel("Participate in the beta on this device").focus();
  await page.keyboard.press("Space");
  await expect(
    panel.getByLabel("Keep optional diagnostic records on this device"),
  ).toBeEnabled();
  expect(
    (await new AxeBuilder({ page }).include("[data-beta-panel]").analyze())
      .violations,
  ).toEqual([]);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(321);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(321);
  await page.goto("/settings/");
  await expect(page.locator("[data-beta-panel] h2")).toHaveText(
    "베타 참여 및 오류 기록",
  );
});
