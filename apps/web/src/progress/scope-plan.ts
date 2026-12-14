import type { Context } from "../../../../packages/progress-engine/src/model.ts";

export function compareScope(
  context: Context,
  scope: { kind: string; country?: string; subdivision?: string },
) {
  return scope.kind === "international"
    ? !context.country
    : scope.country === context.country &&
        scope.subdivision === context.subdivision;
}
