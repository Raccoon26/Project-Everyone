import { expect, test } from "@playwright/test";

test("product has an unavailable textbook state and exposes no internal learning routes", async ({
  page,
  request,
}) => {
  await page.goto("/en/learn/");
  await expect(
    page.getByRole("heading", { name: "Textbooks", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("No public textbooks are available yet.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Synthetic review material/)).toHaveCount(0);
  await page.getByRole("link", { name: "Browse course outlines" }).click();
  await expect(page).toHaveURL(/\/en\/courses\/$/);
  for (const path of [
    "/en/courses/reader-math/textbook/",
    "/en/courses/reader-math/units/counting/",
    "/en/concepts/counting/",
    "/en/learn/recovery/withdrawn-proof-1/",
  ]) {
    const response = await request.get(path);
    expect(response.status()).toBe(404);
    const body = await response.text();
    expect(body).not.toContain("Synthetic review material");
    expect(body).not.toContain("WITHDRAWN_BODY_SHALL_NOT_RENDER");
  }
});
