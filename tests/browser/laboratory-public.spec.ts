import { expect, test } from "@playwright/test";

test("only publishes the laboratory status until authorizations are connected", async ({
  page,
  request,
}) => {
  await page.goto("/en/laboratory/");
  await expect(page.locator("[data-lab-empty]")).toContainText(
    "No approved practical activities or experiments",
  );
  await expect(page.locator("[data-laboratory]")).toHaveCount(0);
  expect((await request.get("/en/laboratory/lab-quadratic/2/")).status()).toBe(
    404,
  );
  const catalog = await (await request.get("/offline-catalog.json")).json();
  expect(catalog.packs).toEqual([]);
});
