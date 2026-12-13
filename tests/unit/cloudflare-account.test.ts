import { expect, it } from "vitest";
import {
  projectCloudflareAccountId,
  requireProjectCloudflareAccount,
} from "../../tools/cloudflare-account.ts";

it("returns only the configured and verified Project Everyone account", () => {
  expect(
    requireProjectCloudflareAccount(
      projectCloudflareAccountId,
      projectCloudflareAccountId,
    ),
  ).toBe("9632c3fc47f622a31e7f55f0a76bd788");
});
it.each([
  [undefined, projectCloudflareAccountId],
  [projectCloudflareAccountId, undefined],
  ["different-account", projectCloudflareAccountId],
  [projectCloudflareAccountId, "different-account"],
])(
  "fails closed for an unverified or mismatched Cloudflare account",
  (configured, verified) => {
    expect(() => requireProjectCloudflareAccount(configured, verified)).toThrow(
      /unknown or outside/,
    );
  },
);
