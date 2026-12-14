import { key } from "../../../../packages/content-schema/src/model.ts";
import {
  learningEventType,
  type LearningEvent,
} from "../../../../packages/learning-engine/src/events.ts";
import {
  clockZone,
  contextSchema,
} from "../../../../packages/progress-engine/src/model.ts";
import { showPosition } from "../../../../packages/progress-engine/src/progress.ts";
import {
  currentContext,
  localProgress,
  notice,
  save,
  temporaryBackup,
  watchActivity,
} from "./local.ts";
import type { ProgressMessages } from "./labels.ts";

for (const root of document.querySelectorAll<HTMLElement>(
  "[data-reading][data-progress-context]",
)) {
  const content = key.parse(JSON.parse(root.dataset.readerContent!));
  const course = root.dataset.readerCourse
    ? key.parse(JSON.parse(root.dataset.readerCourse))
    : undefined;
  const base = contextSchema.parse(JSON.parse(root.dataset.progressContext!));
  const labels = JSON.parse(root.dataset.progressMessages!) as ProgressMessages;
  const status = root.querySelector<HTMLElement>("[data-progress-status]")!;
  const controls = root.querySelector<HTMLElement>("[data-progress-reader]")!;
  controls.hidden = false;
  temporaryBackup(status, labels);
  let sessionId = crypto.randomUUID();
  let tracker: ReturnType<typeof watchActivity> | undefined;
  let lastPosition: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let chain = Promise.resolve();
  const ids = new WeakMap<Event, string>();
  const context = () =>
    currentContext({
      ...base,
      course,
      explanation:
        root.querySelector<HTMLSelectElement>("[data-reader-explanation]")
          ?.value || undefined,
      support:
        root.querySelector<HTMLSelectElement>("[data-reader-support]")?.value ||
        undefined,
    });
  function anchor() {
    if (location.hash) {
      try {
        const id = decodeURIComponent(location.hash.slice(1));
        if (
          Array.from(root.querySelectorAll("[id]")).some(
            (item) => item.id === id,
          )
        )
          return id;
      } catch {
        /* An old fragment can be malformed. */
      }
    }
    const headings = Array.from(
      root.querySelectorAll<HTMLElement>(
        ".lr-material[id], .lr-material :is(h3,h4,h5,h6)[id]",
      ),
    );
    return headings
      .filter(
        (item) =>
          item.getClientRects().length &&
          item.getBoundingClientRect().top <= 120,
      )
      .at(-1)?.id;
  }
  function request(
    action: LearningEvent["action"],
    eventId = crypto.randomUUID(),
    level?: LearningEvent["level"],
  ) {
    const position = action === "open" ? undefined : anchor();
    const scroll =
      action === "open"
        ? undefined
        : Math.max(0, Math.floor(globalThis.scrollY));
    const captured = Date.now();
    const scope = context();
    const incoming = {
      schemaVersion: 1 as const,
      eventId,
      sessionId,
      content,
      course,
      context: scope,
      action,
      position,
      scroll,
      level,
      requiresReview: root.hasAttribute("data-progress-relearn"),
      at: captured,
      zone: clockZone(),
    };
    const work = () =>
      localProgress().then((engine) => engine.learning(incoming));
    const operation = chain.then(() =>
      action === "navigate"
        ? work()
        : save(status, labels, (engine) => engine.learning(incoming)),
    );
    chain = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }
  function emit(action: LearningEvent["action"]) {
    root.dispatchEvent(
      new CustomEvent<LearningEvent>(learningEventType, {
        bubbles: true,
        detail: { schemaVersion: 1, action, content, course },
      }),
    );
  }
  function listen(event: Event) {
    const detail = (event as CustomEvent<LearningEvent>).detail;
    if (
      !detail ||
      detail.schemaVersion !== 1 ||
      detail.content?.id !== content.id ||
      detail.content?.revision !== content.revision ||
      ids.has(event)
    )
      return;
    const id = crypto.randomUUID();
    ids.set(event, id);
    if (detail.action === "restore-position-request") {
      void localProgress()
        .then(async (engine) => {
          const point = showPosition(
            await engine.reading(content, context()),
            content,
          );
          await request(detail.action, id, detail.level);
          const target =
            point?.position && document.getElementById(point.position);
          if (target && root.contains(target) && target.getClientRects().length)
            target.scrollIntoView();
          else globalThis.scrollTo(0, point?.scroll ?? root.offsetTop);
        })
        .catch(() => notice(status, labels, "pgFailure"));
      return;
    }
    void request(detail.action, id, detail.level)
      .then(() => {
        if (detail.action === "bookmark-request")
          notice(status, labels, "pgBookmarked");
      })
      .catch(() => notice(status, labels, "pgFailure"));
  }
  root.addEventListener(learningEventType, listen);
  for (const button of controls.querySelectorAll<HTMLButtonElement>(
    "[data-progress-action]",
  )) {
    button.addEventListener("click", () =>
      emit(button.dataset.progressAction as LearningEvent["action"]),
    );
  }
  const toggle = controls.querySelector<HTMLButtonElement>(
    "[data-progress-timer]",
  )!;
  toggle.addEventListener("click", () =>
    toggle.setAttribute("aria-pressed", String(tracker?.toggle() ?? false)),
  );
  function begin() {
    tracker = watchActivity(sessionId, context, {
      content: () => content,
      error: () => notice(status, labels, "pgFailure"),
    });
  }
  // Read the last committed position before the reader fires its opening request.
  void localProgress()
    .then(async (engine) => {
      const existing = await engine.reading(content, context());
      const usePosition =
        new URL(location.href).searchParams.get("resume") === "1";
      if (usePosition && existing) {
        const point = showPosition(existing, content);
        const selected = root.querySelector<HTMLSelectElement>(
          "[data-reader-level]",
        );
        if (point?.explanation && selected) {
          selected.value = point.explanation;
          selected.dispatchEvent(new Event("change", { bubbles: true }));
        }
        const target =
          point?.position && document.getElementById(point.position);
        if (target && root.contains(target) && target.getClientRects().length)
          target.scrollIntoView();
        else globalThis.scrollTo(0, point?.scroll ?? root.offsetTop);
      }
      if (
        existing?.review ||
        (existing?.completed &&
          existing.completed < content.revision &&
          root.hasAttribute("data-progress-relearn"))
      ) {
        const state = root.querySelector<HTMLElement>(
          "[data-progress-review]",
        )!;
        state.hidden = false;
      }
    })
    .catch(() => notice(status, labels, "pgFailure"));
  begin();
  globalThis.addEventListener(
    "scroll",
    () => {
      globalThis.clearTimeout(timer);
      timer = globalThis.setTimeout(() => {
        const next = anchor();
        if (next !== lastPosition) {
          lastPosition = next;
          void request("navigate").catch(() =>
            notice(status, labels, "pgFailure"),
          );
        }
      }, 400);
    },
    { passive: true },
  );
  globalThis.addEventListener("pagehide", () => {
    globalThis.clearTimeout(timer);
    tracker?.close();
  });
  globalThis.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      sessionId = crypto.randomUUID();
      begin();
    }
  });
}
