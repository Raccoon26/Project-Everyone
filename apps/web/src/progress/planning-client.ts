import { openPlanning } from "./planning-ui.ts";
import { plans } from "./study-plan-client.ts";
import { examinations } from "./exam-client.ts";
import type { ProgressMessages } from "./labels.ts";

for (const container of document.querySelectorAll<HTMLElement>(
  "[data-planning]",
)) {
  void (async () => {
    const ui = await openPlanning(container);
    const page = container.dataset.planning ?? "home";
    if (["home", "calendar", "today"].includes(page)) await plans(ui, page);
    else await examinations(ui, page);
  })().catch(() => {
    const status = container.querySelector("[data-pl-status]");
    if (status)
      status.textContent = (
        JSON.parse(container.dataset.progressLabels!) as ProgressMessages
      ).pgFailure;
  });
}
