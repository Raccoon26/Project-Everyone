import {
  consentKey,
  diagnosticKey,
  readConsent,
  saveConsent,
  purgeDiagnostics,
  exportDiagnostics,
  record,
} from "./state.ts";
import type { BetaLabels } from "./labels.ts";
const root = document.querySelector<HTMLElement>("[data-beta-panel]");
if (root) {
  const l = JSON.parse(root.dataset.labels!) as BetaLabels;
  const select = <T extends HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!;
  const form = select<HTMLFormElement>("[data-beta-form]");
  const participating = select<HTMLInputElement>('[name="participating"]');
  const opt = select<HTMLInputElement>('[name="diagnostics"]');
  const status = select("[data-beta-status]");
  const access = select<HTMLButtonElement>("[data-beta-access]");
  const exportButton = select<HTMLButtonElement>("[data-beta-export]");
  const refresh = () => {
    const state = readConsent(localStorage);
    const rows = purgeDiagnostics(localStorage);
    participating.checked = state.participating;
    opt.checked = state.diagnostics;
    opt.disabled = !participating.checked;
    access.disabled = !state.diagnostics;
    exportButton.disabled = !state.diagnostics;
    select("[data-beta-state]").textContent =
      `${state.participating ? l.active : l.inactive} · ${state.diagnostics ? l.enabled : l.disabled}`;
    select("[data-beta-date]").textContent = state.changedAt
      ? new Intl.DateTimeFormat(root.lang, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(state.changedAt)
      : "—";
    select("[data-beta-count]").textContent = String(
      rows.reduce((sum, row) => sum + row.count, 0),
    );
  };
  const action = (work: () => void, success: string) => {
    try {
      work();
      refresh();
      status.textContent = success;
    } catch {
      status.textContent = l.failed;
    }
  };
  participating.addEventListener("change", () => {
    opt.disabled = !participating.checked;
    if (!participating.checked) opt.checked = false;
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    action(() => {
      saveConsent(localStorage, participating.checked, opt.checked);
    }, l.saved);
  });
  select("[data-beta-withdraw]").addEventListener("click", () =>
    action(() => {
      saveConsent(localStorage, false, false);
    }, l.saved),
  );
  select("[data-beta-clear]").addEventListener("click", () =>
    action(() => localStorage.removeItem(diagnosticKey), l.removed),
  );
  access.addEventListener("click", () =>
    action(() => {
      record(localStorage, "accessibility", "reported");
    }, l.saved),
  );
  exportButton.addEventListener("click", () =>
    action(() => {
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(exportDiagnostics(localStorage), null, 2)], {
          type: "application/json",
        }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "project-everyone-beta-diagnostics.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, l.saved),
  );
  window.addEventListener("storage", (event) => {
    if (
      event.key === consentKey ||
      event.key === diagnosticKey ||
      event.key === null
    )
      action(() => undefined, "");
  });
  action(() => {
    form.inert = false;
  }, "");
}
