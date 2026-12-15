import { identity, type ContentKey } from "../../content-schema/src/model.ts";
import {
  schedule,
  type Assigned,
  type Calendar,
} from "../../planning-engine/src/calendar.ts";
import type { TaskInput } from "../../progress-engine/src/planning.ts";
import { reference, type GraphNode } from "./graph.ts";
import type { Path } from "./path.ts";

export function schedulePath(
  path: Path,
  calendar: Calendar,
  now: string,
  minutes: number,
  existing: readonly Assigned[] = [],
  optional: readonly GraphNode[] = [],
  skipped: readonly ContentKey[] = [],
) {
  const excluded = new Set(skipped.map(identity));
  const selected = new Map(
    path.steps.flatMap((item) =>
      item.node.href && !excluded.has(identity(item.node))
        ? [[identity(item.node), item] as const]
        : [],
    ),
  );
  const excludedCovered = new Set(
    path.steps.flatMap((item) =>
      excluded.has(identity(item.node)) ? [identity(item.node)] : [],
    ),
  );
  const rows = new Map<string, TaskInput>();
  function add(node: GraphNode, priority: number, prerequisites: ContentKey[]) {
    const source = identity(node);
    if (rows.has(source)) return;
    rows.set(source, {
      source,
      title: node.title.slice(0, 160),
      activity: node.kind === "unit" ? "read" : "concept",
      scheduled: now,
      minutes,
      priority,
      prerequisites: prerequisites.map(reference),
      locked: false,
      content: reference(node),
    });
  }
  for (const item of selected.values())
    add(
      item.node,
      item.role === "required" ? 6 : 3,
      item.requires.filter((key) => !excludedCovered.has(identity(key))),
    );
  for (const node of optional) if (node.href) add(node, 1, []);
  const candidates = [...rows.values()].map((row) => ({
    key: row.source,
    minutes: row.minutes,
    priority: row.priority,
    available: path.complete,
    dependencies: row.prerequisites.map(identity),
  }));
  const preview = schedule(calendar, candidates, existing, now);
  const tasks = preview.tasks
    .flatMap(({ key, day, fixed, complete }) => {
      const task = rows.get(key);
      return !task || fixed || complete ? [] : [{ ...task, scheduled: day }];
    })
    .map((task, sequence) => ({ ...task, sequence }));
  return { ...preview, tasks, rows };
}
