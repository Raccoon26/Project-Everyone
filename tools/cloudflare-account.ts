// A public account identifier, not a credential. Import this guard in future
// Cloudflare tooling before configuration changes, deployments or resource work.
export const projectCloudflareAccountId = "9632c3fc47f622a31e7f55f0a76bd788";

export function requireProjectCloudflareAccount(
  configuredId: unknown,
  verifiedAccountId: unknown,
) {
  if (
    configuredId !== projectCloudflareAccountId ||
    verifiedAccountId !== projectCloudflareAccountId
  ) {
    throw new Error(
      "Cloudflare account is unknown or outside the Project Everyone boundary",
    );
  }
  return projectCloudflareAccountId;
}
