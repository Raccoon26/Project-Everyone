import { expect, test } from "@playwright/test";

test("public builds omit the editor and editorial account endpoints", async ({
  request,
}) => {
  for (const path of [
    "/en/admin/",
    "/ko/admin/",
    "/api/account/editorial/studio",
  ])
    expect((await request.get(path)).status()).toBe(404);
  expect(
    await request.get("/en/").then((response) => response.text()),
  ).not.toContain("Editorial draft example");
});
