import { response } from "../account/service.ts";
import { object, PayloadLimit, readText } from "../account/http.ts";
import { messageLimit, pageSize, syncPath, syncVersion } from "./contracts.ts";
import type { Database, Usage } from "./db.ts";
import {
  admit,
  natural,
  pull,
  push,
  readMutations,
  SyncError,
  type Owner,
} from "./repository.ts";

export function syncApi(
  db: Database,
  usage?: Usage,
  options: {
    rate?: (owner: string) => Promise<boolean>;
    readOnly?: boolean;
    deferWritesSeconds?: number;
    quota?: number;
  } = {},
) {
  return async (request: Request, owner: Owner) => {
    const route = new URL(request.url).pathname.slice(syncPath.length);
    if (!["push", "pull", "export"].includes(route))
      return response(404, { error: "unavailable" });
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return response(415, { error: "format" });
    try {
      const raw = await readText(request, messageLimit);
      if (usage) usage.incomingBytes += new TextEncoder().encode(raw).length;
      let body: Record<string, unknown>;
      try {
        body = object(JSON.parse(raw));
      } catch {
        throw new SyncError("format", 400);
      }
      if (body.version !== syncVersion) throw new SyncError("upgrade", 426);
      if (body.confirm !== true) throw new SyncError("confirmation", 400);
      const retry = body.retry ?? 0;
      if (!natural(retry) || retry > 2) throw new SyncError("retry", 400);
      if (usage && retry > 0) usage.retries++;
      if (route === "push" && options.readOnly)
        return response(
          503,
          { error: "unavailable" },
          { "Retry-After": "120" },
        );
      if (route === "push" && options.deferWritesSeconds)
        return response(
          503,
          { error: "unavailable" },
          { "Retry-After": String(options.deferWritesSeconds) },
        );
      const allowed = options.rate
        ? await options.rate(owner.account)
        : await admit(db, owner);
      if (!allowed)
        return response(429, { error: "rate" }, { "Retry-After": "60" });
      const success = (data: unknown) => {
        if (usage)
          usage.outgoingBytes += new TextEncoder().encode(
            JSON.stringify(data),
          ).length;
        return response(200, data);
      };
      if (route === "push") {
        let events;
        try {
          events = readMutations(body);
        } catch (error) {
          if (error instanceof SyncError) throw error;
          throw new SyncError("record", 400);
        }
        return success({
          receipts: await push(db, owner, events, usage, options.quota),
        });
      }
      const { cursor, snapshot, limit = pageSize } = body;
      if (
        !natural(cursor) ||
        !natural(limit) ||
        limit < 1 ||
        limit > pageSize ||
        (snapshot !== undefined && !natural(snapshot)) ||
        (route === "export" && cursor > 0 && snapshot === undefined)
      )
        throw new SyncError("cursor", 400);
      return success(
        await pull(
          db,
          owner,
          cursor,
          route === "export" ? (snapshot as number | undefined) : undefined,
          limit,
        ),
      );
    } catch (error) {
      if (error instanceof SyncError)
        return response(error.status, { error: error.message });
      if (error instanceof PayloadLimit)
        return response(413, { error: "size" });
      return response(503, { error: "unavailable" }, { "Retry-After": "30" });
    }
  };
}
