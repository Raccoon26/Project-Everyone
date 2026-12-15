import { expect, test } from "@playwright/test";

test("keeps the approved product search empty and fetches no review or account data", async ({
  page,
  request,
}) => {
  const traffic: string[] = [];
  page.on("request", (event) => traffic.push(event.url()));
  await page.goto("/en/search/?library=1&sq=archive");
  await expect(page.locator("[data-library-status]")).toContainText(
    "No materials match",
  );
  await expect(page.locator("[data-library-list] li")).toHaveCount(0);
  const pointer = await (await request.get("/search-data/catalog.json")).json();
  expect(pointer.channel).toBe("public");
  const manifest = await (
    await request.get(`/search-data/${pointer.manifest.sha256}.json`)
  ).json();
  expect(manifest.segments).toEqual([]);
  expect(
    traffic.every(
      (url) =>
        new URL(url).hostname === "127.0.0.1" &&
        !/\/api\/|\/question-bank\//u.test(url),
    ),
  ).toBe(true);
});
