import { expect, test } from "@playwright/test";

test("offers the studio without a review bank or institutional answers", async ({
  page,
  request,
}) => {
  await page.goto("/en/teachers/print/");
  await expect(
    page.getByRole("heading", { name: "Teaching materials studio" }),
  ).toBeVisible();
  await expect(page.locator("[data-print-answers]")).toHaveCount(0);
  expect((await request.get("/print-data/catalog.json")).status()).toBe(404);
  expect((await request.get("/grading-bank/feedback/1/")).status()).toBe(404);
});
