import { record, purgeDiagnostics, type Category } from "./state.ts";

export function diagnostic(category: Category, code: string) {
  try {
    record(localStorage, category, code);
  } catch {
    /* Optional diagnostics must never block learning. */
  }
}

export function installDiagnostics() {
  try {
    purgeDiagnostics(localStorage);
  } catch {
    /* Storage may be unavailable. */
  }
  window.addEventListener("error", () => diagnostic("rendering", "unexpected"));
  window.addEventListener("unhandledrejection", () =>
    diagnostic("rendering", "unexpected"),
  );
}
