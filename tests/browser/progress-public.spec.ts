import { expect, test } from "@playwright/test";

test("actual product opens an empty study area without review data or off-origin requests", async ({
  page,
  request,
}) => {
  const outside: string[] = [];
  page.on("request", (item) => {
    const url = new URL(item.url());
    if (url.hostname !== "127.0.0.1") outside.push(url.hostname);
  });
  await page.goto("/en/my-learning/");
  await expect(page.locator("[data-pg-interactive]")).toBeVisible();
  await expect(page.locator(".pg-list").first()).toContainText(
    "No learning records yet.",
  );
  await expect(page.locator("main")).not.toContainText(
    "Synthetic review material",
  );
  expect(outside).toEqual([]);
  expect((await request.get("/progress-check/")).status()).toBe(404);
});
