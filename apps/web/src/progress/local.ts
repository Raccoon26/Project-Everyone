import { diagnostic } from "../beta/diagnostics.ts";
import {
  clockZone,
  contextSchema,
  type Context,
} from "../../../../packages/progress-engine/src/model.ts";
import {
  Conflict,
  Progress,
} from "../../../../packages/progress-engine/src/progress.ts";
import {
  indexedStore,
  memoryStore,
} from "../../../../packages/progress-engine/src/store.ts";
import { activeInterval } from "../../../../packages/progress-engine/src/statistics.ts";
import {
  readPreferences,
  storageKey,
} from "../../../../packages/localization/src/preferences.ts";
import { languageRegistry } from "../../../../packages/localization/src/routes.ts";
import type { ProgressMessages } from "./labels.ts";

let opened: Promise<Progress> | undefined;
const updates =
  typeof BroadcastChannel === "function"
    ? new BroadcastChannel("project-everyone-progress")
    : undefined;
export const studyChanged = "project-everyone:progress-changed";
updates?.addEventListener("message", () =>
  document.dispatchEvent(new Event(studyChanged)),
);
export function changed() {
  updates?.postMessage(1);
  document.dispatchEvent(new Event(studyChanged));
}
export function localProgress() {
  return (opened ??= (async () => {
    let store;
    try {
      store = await indexedStore();
      return await Progress.open(store);
    } catch {
      store?.close();
      return Progress.open(memoryStore());
    }
  })());
}
export function currentContext(extra: Context = {}): Context {
  let preferences: ReturnType<typeof readPreferences> | undefined;
  try {
    preferences = readPreferences(
      localStorage.getItem(storageKey),
      Object.keys(languageRegistry),
    );
  } catch {
    /* Private browsing can block browser settings. */
  }
  const manual = preferences?.manual;
  const ui = document.documentElement.lang;
  return contextSchema.parse({
    ...extra,
    ui,
    explanation: extra.explanation ?? manual?.explanationLocale,
    target: extra.target ?? manual?.targetLocale,
    support: extra.support ?? manual?.supportLocale,
  });
}
export function notice(
  status: HTMLElement,
  labels: ProgressMessages,
  key: keyof ProgressMessages,
) {
  status.textContent = labels[key];
  status.dir = "auto";
}
export function temporaryBackup(status: HTMLElement, labels: ProgressMessages) {
  void localProgress()
    .then((engine) => {
      if (engine.store.persistent || !status.isConnected) return;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ds-button";
      button.textContent = labels.pgBackup;
      button.addEventListener("click", () => {
        void import("../../../../packages/progress-engine/src/backup.ts")
          .then(({ exportBackup }) => exportBackup(engine))
          .then((data) => {
            const url = URL.createObjectURL(
              new Blob([data], { type: "application/x-ndjson" }),
            );
            const link = document.createElement("a");
            link.href = url;
            link.download = "temporary-learning.jsonl";
            link.click();
            globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000);
          })
          .catch(() => notice(status, labels, "pgFailure"));
      });
      status.after(button);
    })
    .catch(() => notice(status, labels, "pgFailure"));
}
export async function save<T>(
  status: HTMLElement,
  labels: ProgressMessages,
  work: (engine: Progress) => Promise<T>,
) {
  notice(status, labels, "pgSaving");
  try {
    const engine = await localProgress();
    const result = await work(engine);
    notice(status, labels, engine.store.persistent ? "pgSaved" : "pgTemporary");
    changed();
    return result;
  } catch (error) {
    if (error instanceof DOMException && error.name === "QuotaExceededError")
      diagnostic("storage", "quota");
    else if (!(error instanceof Conflict)) diagnostic("storage", "unavailable");
    notice(
      status,
      labels,
      error instanceof Conflict ? "pgConflict" : "pgFailure",
    );
    throw error;
  }
}
export function watchActivity(
  sessionId: string,
  getContext: () => Context,
  options: {
    content?: () => Parameters<Progress["activity"]>[0]["content"];
    elapsed?: (ms: number) => void;
    error?: () => void;
  } = {},
) {
  const now = () => ({ mono: performance.now(), wall: Date.now() });
  let last = now();
  let intent = last.mono;
  let enabled = true;
  let running = false;
  const mark = () => {
    intent = performance.now();
  };
  function check() {
    const current = now();
    const allowed =
      enabled && document.visibilityState === "visible" && document.hasFocus();
    const interval = activeInterval(last, current, intent, allowed);
    last = current;
    if (!interval || running) return;
    running = true;
    void localProgress()
      .then((db) =>
        db.activity({
          sessionId,
          content: options.content?.(),
          context: getContext(),
          zone: clockZone(),
          ...interval,
        }),
      )
      .then((recorded) => options.elapsed?.(recorded))
      .catch(() => options.error?.())
      .finally(() => {
        running = false;
      });
  }
  const timer = globalThis.setInterval(check, 10_000);
  const reset = () => {
    last = now();
  };
  for (const event of ["pointerdown", "keydown", "scroll", "input"])
    document.addEventListener(event, mark, { passive: true });
  document.addEventListener("visibilitychange", reset);
  globalThis.addEventListener("focus", reset);
  globalThis.addEventListener("blur", reset);
  return {
    toggle() {
      enabled = !enabled;
      reset();
      mark();
      return enabled;
    },
    close() {
      globalThis.clearInterval(timer);
      for (const event of ["pointerdown", "keydown", "scroll", "input"])
        document.removeEventListener(event, mark);
      document.removeEventListener("visibilitychange", reset);
      globalThis.removeEventListener("focus", reset);
      globalThis.removeEventListener("blur", reset);
      void localProgress()
        .then((db) => db.closeSession(sessionId))
        .catch(() => undefined);
    },
  };
}
