import { diagnostic } from "../beta/diagnostics.ts";
import {
  downloadAccount,
  readSyncStatus,
  resolveConflict,
  restoreAccount,
  synchronize,
  SyncWaiting,
  type SyncSession,
} from "./sync-client.ts";
import { forgetVault, type Entry } from "./sync-vault.ts";
import type { SyncLabels } from "./sync-labels.ts";

const errors = new Map<string, keyof SyncLabels>([
  ["offline", "offline"],
  ["waiting", "waiting"],
  ["service", "service"],
  ["session", "session"],
  ["upgrade", "upgrade"],
  ["conflict", "conflict"],
  ["capacity", "capacity"],
  ["storage", "storage"],
  ["busy", "busy"],
  ["snapshot-changed", "snapshot"],
  ["record-size", "capacity"],
  ["size", "capacity"],
]);

export function syncView(root: HTMLElement) {
  const panel = root.querySelector<HTMLElement>("[data-sync-panel]")!;
  const labels = JSON.parse(panel.dataset.copy!) as SyncLabels;
  const status = panel.querySelector<HTMLElement>("[data-sync-status]")!;
  const consent = panel.querySelector<HTMLInputElement>("[data-sync-consent]")!;
  const restoreConsent = panel.querySelector<HTMLInputElement>(
    "[data-sync-restore-consent]",
  )!;
  const conflictGroup = panel.querySelector<HTMLElement>(
    "[data-sync-conflicts]",
  )!;
  const list = panel.querySelector<HTMLUListElement>("[data-sync-list]")!;
  let current: SyncSession | undefined;
  let controller = new AbortController();
  let busy = false;
  let activeAction: string | undefined;
  let retryUntil = 0;
  const say = (state: keyof SyncLabels) => {
    status.textContent = labels[state];
  };

  function conflicts(entries: Entry[]) {
    list.replaceChildren();
    conflictGroup.hidden = entries.length === 0;
    for (const row of entries) {
      const item = document.createElement("li");
      const title = document.createElement("p");
      const a = row.conflict?.record;
      const b = row.remote?.record;
      title.textContent = a && "title" in a ? String(a.title) : row.id;
      item.append(title);
      if (a?.kind === "note" && b?.kind === "note") {
        const device = document.createElement("p");
        const account = document.createElement("p");
        device.textContent = labels.keepDevice + " — " + a.body;
        account.textContent = labels.keepAccount + " — " + b.body;
        item.append(device, account);
      }
      for (const retain of [true, false]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ds-button";
        button.textContent = retain ? labels.keepDevice : labels.keepAccount;
        button.addEventListener("click", () =>
          run("sync", (session, signal) =>
            resolveConflict(session, row, retain, signal),
          ),
        );
        item.append(button);
      }
      list.append(item);
    }
  }
  function run(action: string, custom?: ReadConflict) {
    const session = current;
    if (!session || busy) return;
    if (Date.now() < retryUntil) {
      say("waiting");
      return;
    }
    if (
      (action === "sync" && !consent.checked) ||
      (action === "restore" && !restoreConsent.checked)
    ) {
      say("missingConsent");
      (action === "restore" ? restoreConsent : consent).focus();
      return;
    }
    const active = controller.signal;
    const signal = AbortSignal.any([active, AbortSignal.timeout(80_000)]);
    busy = true;
    activeAction = action;
    say("running");
    void (async () => {
      if (custom) {
        const entries = await custom(session, signal);
        signal.throwIfAborted();
        conflicts(entries);
        say(entries.length ? "conflict" : "complete");
      } else if (action === "export") {
        say((await downloadAccount(session, signal)) ? "exported" : "more");
      } else if (action === "restore") {
        say((await restoreAccount(session, signal)) ? "restored" : "more");
      } else {
        const result = await synchronize(session, signal);
        signal.throwIfAborted();
        conflicts(result.conflicts);
        if (result.conflicts.length) diagnostic("synchronization", "conflict");
        say(
          result.conflicts.length
            ? "conflict"
            : result.more
              ? "more"
              : "complete",
        );
      }
    })()
      .catch((error: unknown) => {
        if (active.aborted) return;
        const code = error instanceof Error ? error.message : "";
        if (error instanceof SyncWaiting)
          retryUntil = Math.max(retryUntil, error.until);
        diagnostic(
          "synchronization",
          code === "waiting"
            ? "waiting"
            : code === "conflict"
              ? "conflict"
              : "unavailable",
        );
        say(
          errors.get(code) ??
            (action === "restore" ? "restoreError" : "service"),
        );
      })
      .finally(() => {
        if (!active.aborted) {
          busy = false;
          activeAction = undefined;
        }
      });
  }
  for (const [control, action] of [
    [consent, "sync"],
    [restoreConsent, "restore"],
  ] as const) {
    control.addEventListener("change", () => {
      if (!control.checked && activeAction === action) {
        controller.abort();
        controller = new AbortController();
        busy = false;
        activeAction = undefined;
        say("missingConsent");
      }
    });
  }
  type ReadConflict = (
    session: SyncSession,
    signal: AbortSignal,
  ) => Promise<Entry[]>;
  panel.addEventListener("click", (event) => {
    if (
      event.target instanceof HTMLButtonElement &&
      event.target.dataset.syncAction
    )
      run(event.target.dataset.syncAction);
  });
  globalThis.addEventListener("offline", () => {
    if (current) say("offline");
  });
  globalThis.addEventListener("online", () => {
    if (current && !busy) say(Date.now() < retryUntil ? "waiting" : "ready");
  });
  return {
    set(next?: SyncSession) {
      if (current?.account === next?.account && current?.csrf === next?.csrf)
        return;
      controller.abort();
      controller = new AbortController();
      busy = false;
      activeAction = undefined;
      if (current?.account !== next?.account) retryUntil = 0;
      current = next;
      panel.hidden = !next;
      consent.checked = false;
      restoreConsent.checked = false;
      conflicts([]);
      say(navigator.onLine ? "ready" : "offline");
      if (next) {
        const signal = controller.signal;
        void readSyncStatus(next)
          .then((records) => {
            if (!signal.aborted && !busy && records.length) {
              conflicts(records);
              say("conflict");
            }
          })
          .catch(() => undefined);
      }
    },
    forget(account: string) {
      void forgetVault(account).catch(() => undefined);
    },
  };
}
