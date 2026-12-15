import { expect, test } from "@playwright/test";

test("leaves sign-in inactive on the public build and keeps guest study and local data available", async ({
  page,
}) => {
  const external: string[] = [];
  const traffic: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1") external.push(url.href);
    if (url.pathname.startsWith("/api/account/")) traffic.push(url.pathname);
  });
  await page.goto("/en/login/");
  await expect(
    page.getByRole("heading", { name: "Sign in or create an account" }),
  ).toBeVisible();
  await expect(
    page.getByText("Google sign-in is awaiting setup.", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Continue with Google" }),
  ).toHaveCount(0);
  await page.getByText("Account recovery and shared devices").click();
  await expect(
    page.getByRole("link", {
      name: "Manage records on this device",
      exact: true,
    }),
  ).toHaveAttribute("href", "/en/my-learning/data/");
  await page
    .getByRole("link", { name: "Continue learning without signing in" })
    .click();
  await expect(page).toHaveURL(/\/en\/subjects\/$/u);
  expect((await page.request.get("/api/account/session")).status()).toBe(404);
  expect(external).toEqual([]);
  expect(traffic).toEqual([]);
});
