import locale from "./locale-bootstrap/worker.ts";
import account from "./sync/worker.ts";
import { accountPath } from "./account/contracts.ts";
import { response } from "./account/service.ts";
import { projectCloudflareAccountId } from "../tools/cloudflare-account.ts";

type SyncEnvironment = Parameters<typeof account.fetch>[1];
type Environment = SyncEnvironment & {
  ASSETS: { fetch(request: Request): Promise<Response> };
  LOCALE_ENABLED?: string;
};

// Configure static assets to handle ordinary navigation before this Worker.
// Only /api/* needs the Worker; ASSETS is the fallback for direct invocations.
export default {
  async fetch(request: Request, env: Environment) {
    const path = new URL(request.url).pathname;
    if (path === "/api" || path.startsWith("/api/")) {
      if (env.CLOUDFLARE_ACCOUNT_ID !== projectCloudflareAccountId)
        return response(404, { error: "unavailable" });
      if (path === "/api/locale-bootstrap" && env.LOCALE_ENABLED === "1")
        return locale.fetch(request);
      if (path.startsWith(accountPath)) return account.fetch(request, env);
      return response(404, { error: "unavailable" });
    }
    // Static reading stays available independently of account availability.
    return env.ASSETS.fetch(request);
  },
  async scheduled(controller: unknown, env: Environment) {
    await account.scheduled(controller, env);
  },
};
