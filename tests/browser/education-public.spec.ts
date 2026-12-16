import { expect, test } from "@playwright/test";

test("offers education navigation with no unapproved releases", async ({
  page,
  request,
}) => {
  await page.goto("/en/exams/");
  await page.getByRole("link", { name: "Browse curricula" }).click();
  await expect(
    page.getByRole("heading", { name: "Curriculum explorer" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Reviewed editions will appear when they are approved for publication.",
    ),
  ).toBeVisible();
  await expect(page.locator("[data-education][data-index]")).toHaveCount(0);
  const index = await (await request.get("/search-data/catalog.json")).json();
  expect(index.channel).toBe("public");
});
