import { progressPath } from "../../../../packages/progress-engine/src/progress.ts";
import { localProgress } from "./local.ts";

for (const root of document.querySelectorAll<HTMLElement>(
  "[data-progress-home]",
)) {
  void localProgress()
    .then(async (engine) => {
      const row = (await engine.query({ kind: "reading", limit: 1 }))
        .records[0];
      const link = root.querySelector<HTMLAnchorElement>(
        "[data-progress-recent]",
      )!;
      if (row?.kind === "reading") {
        const path = progressPath(row.content, row.context.course);
        if (path) {
          const prefix = (root.dataset.progressBase ?? "").replace(
            /\/my-learning\/$/u,
            "",
          );
          link.href = prefix + path + "?resume=1";
        }
        root.hidden = false;
        return;
      }
      root.hidden = !(
        await engine.query({
          kind: "draft",
          limit: 1,
          filter: (entry) => entry.kind === "draft" && entry.active,
        })
      ).records.length;
    })
    .catch(() => undefined);
}
