import { expect, test } from "@playwright/test";

test("shows the approved empty state and keeps synthetic records off the product origin", async ({
  page,
  request,
}) => {
  await page.goto("/en/knowledge/");
  await expect(
    page.getByRole("heading", { name: "Knowledge map" }),
  ).toBeVisible();
  await expect(
    page.getByText("No approved learning relationships are available yet."),
  ).toBeVisible();
  await expect(page.locator(".kn-disciplines li")).toHaveCount(22);
  await page.goto("/en/my-learning/pathways/");
  await expect(
    page.getByRole("heading", { name: "Learning pathways" }),
  ).toBeVisible();
  expect((await request.get("/knowledge-data/manifest.json")).status()).toBe(
    404,
  );
});
