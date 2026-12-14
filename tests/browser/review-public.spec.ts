import { expect, test } from "@playwright/test";

test("public review opens with local empty records and excludes the review fixture", async ({
  page,
  request,
}) => {
  const offOrigin: string[] = [];
  page.on("request", (item) => {
    const url = new URL(item.url());
    if (url.hostname !== "127.0.0.1") offOrigin.push(url.hostname);
  });
  await page.goto("/en/my-learning/review/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Review center",
  );
  await expect(page.locator("[data-review-app]")).toBeVisible();
  await expect(page.locator("[data-review-output]")).not.toContainText(
    "Synthetic",
  );
  expect(offOrigin).toEqual([]);
  expect((await request.get("/review-check/")).status()).toBe(404);
  expect((await request.get("/question-bank/catalog.json")).status()).toBe(404);
});
