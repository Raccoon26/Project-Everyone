import { PayloadLimit, readText } from "../account/http.ts";
import { response } from "../account/service.ts";
import { key, releaseId } from "../../packages/content-schema/src/model.ts";
import { ContentError } from "../../packages/content-schema/src/validation.ts";
import {
  actionRoles,
  change,
  editorialSchema as z,
  listQuery,
  reviewRoles,
  type Grant,
} from "../../packages/content-schema/src/editorial.ts";
import { EditorialError, type editorialWorkspace } from "./workspace.ts";

const call = z.discriminatedUnion("view", [
  z.strictObject({ view: z.literal("status") }),
  z.strictObject({ view: z.literal("list"), query: listQuery }),
  z.strictObject({ view: z.literal("detail"), target: key }),
  z.strictObject({ view: z.literal("compare"), target: key, previous: key }),
  z.strictObject({
    view: z.literal("statistics"),
    query: listQuery.optional(),
  }),
  z.strictObject({ view: z.literal("release") }),
  z.strictObject({ view: z.literal("preview"), release: releaseId }),
  z.strictObject({
    view: z.literal("audit"),
    before: z.number().int().positive().optional(),
  }),
  z.strictObject({ view: z.literal("change"), id: z.uuid(), command: change }),
]);
type Workspace = Awaited<ReturnType<typeof editorialWorkspace>>;

export function editorialEndpoint(
  resolve: (
    account: string,
  ) => Promise<{ grant: Grant; workspace: Workspace } | undefined>,
) {
  return async (request: Request, owner: { account: string; now: number }) => {
    if (new URL(request.url).pathname !== "/api/account/editorial/studio")
      return response(404, { error: "UNAVAILABLE" });
    const access = await resolve(owner.account).catch(() => null);
    if (access === null)
      return response(503, { error: "WORKSPACE_UNAVAILABLE" });
    if (!access) return response(403, { error: "FORBIDDEN" });
    if (
      request.headers.get("content-type")?.split(";")[0]?.trim() !==
      "application/json"
    )
      return response(415, { error: "JSON_REQUIRED" });
    const { grant, workspace } = access;
    try {
      const input = call.parse(
        JSON.parse(await readText(request, 4 * 1024 * 1024)),
      );
      switch (input.view) {
        case "status":
          return response(200, {
            role: grant.role,
            actions: Object.entries(actionRoles)
              .filter(([, roles]) => roles.includes(grant.role))
              .map(([action]) => action),
            reviews: reviewRoles[grant.role] ?? [],
          });
        case "list":
          return response(200, workspace.list(input.query));
        case "detail":
          return response(200, workspace.detail(grant, input.target));
        case "compare":
          if (input.target.id !== input.previous.id)
            return response(422, { error: "SAME_ID_REQUIRED" });
          return response(200, {
            current: workspace.detail(grant, input.target),
            previous: workspace.detail(grant, input.previous),
          });
        case "statistics":
          return response(200, await workspace.stats(owner.now, input.query));
        case "release":
          return response(200, {
            active: (await workspace.active())?.manifest ?? null,
          });
        case "preview":
          return response(200, await workspace.preview(input.release));
        case "audit":
          return response(
            200,
            workspace.audit(grant, input.before ?? Number.MAX_SAFE_INTEGER),
          );
        case "change":
          return response(
            200,
            await workspace.perform(grant, input.id, input.command, owner.now),
          );
      }
    } catch (error) {
      if (error instanceof EditorialError)
        return response(error.status, { error: error.code });
      if (error instanceof ContentError)
        return response(422, {
          error: "CONTENT_VALIDATION",
          issues: error.issues,
        });
      if (error instanceof PayloadLimit)
        return response(413, { error: "BATCH_TOO_LARGE" });
      if (error instanceof SyntaxError)
        return response(400, { error: "INVALID_JSON" });
      if (error instanceof z.ZodError)
        return response(422, {
          error: "INVALID_INPUT",
          issues: error.issues.map(({ path, code }) => ({
            field: path.join("."),
            code,
          })),
        });
      return response(409, { error: "OPERATION_FAILED" });
    }
  };
}
