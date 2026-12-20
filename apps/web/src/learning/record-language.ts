import {
  readPreferences,
  storageKey,
} from "../../../../packages/localization/src/preferences.ts";
import { languageRegistry } from "../../../../packages/localization/src/routes.ts";
import type { headingVariants } from "../../../../packages/learning-engine/src/lesson.ts";

export function materialPreference() {
  for (const storage of ["localStorage", "sessionStorage"] as const) {
    try {
      const value = window[storage].getItem(storageKey);
      if (value) {
        const settings = readPreferences(value, Object.keys(languageRegistry));
        return settings.manual.explanationLocale ?? settings.automatic?.locale;
      }
    } catch {
      /* Storage may be disabled. */
    }
  }
  return undefined;
}

export function applyRecordLanguage(root: HTMLElement, locale: string) {
  const variants = JSON.parse(root.dataset.readerHeader ?? "[]") as Awaited<
    ReturnType<typeof headingVariants>
  >;
  const requested =
    !location.hash &&
    new URLSearchParams(location.search).get("material-translation");
  const selected =
    variants.find(
      (row) =>
        row.tag === locale &&
        row.available &&
        (!requested || requested === `${row.key.id}@${row.key.revision}`),
    ) ?? variants.find((row) => row.tag === root.dataset.readerOriginal);
  if (!selected) return;
  for (const [selector, value] of [
    ["[data-record-title]", selected.title],
    ["[data-record-summary]", selected.summary],
  ] as const) {
    const field = root.querySelector<HTMLElement>(selector);
    if (!field) continue;
    field.textContent = value;
    field.lang = selected.tag;
    field.dir = "auto";
    field.hidden = !value;
    field.dataset.materialRevision = `${selected.key.id}@${selected.key.revision}`;
  }
  const notice = root.querySelector<HTMLElement>(
    "[data-record-language-status]",
  );
  if (notice) notice.hidden = selected.tag === locale;
}

export function initTextbookLanguage(root: HTMLElement) {
  const select = root.querySelector<HTMLSelectElement>(
    "[data-record-language]",
  );
  if (!select) return;
  const requested = new URLSearchParams(location.search).get(
    "material-language",
  );
  if (requested && [...select.options].some(({ value }) => value === requested))
    select.value = requested;
  const update = () =>
    applyRecordLanguage(
      root,
      select.value || materialPreference() || document.documentElement.lang,
    );
  select.addEventListener("change", update);
  window.addEventListener("storage", ({ key }) => {
    if (key === storageKey || key === null) update();
  });
  update();
}
