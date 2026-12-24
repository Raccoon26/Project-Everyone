import {
  storageKey,
  readPreferences,
} from "../../../../packages/localization/src/preferences.ts";
import { languageRegistry } from "../../../../packages/localization/src/routes.ts";
import { applyRecordLanguage } from "./record-language.ts";
import {
  learningEventType,
  type LearningEvent,
} from "../../../../packages/learning-engine/src/events.ts";

function initialize(root: HTMLElement) {
  const tools = root.querySelector<HTMLElement>("[data-reader-tools]");
  if (!tools) return;
  const choices = Object.keys(languageRegistry);
  const toolsKey = "project-everyone:reading-preferences";
  function local(key: string): string | null {
    for (const name of ["localStorage", "sessionStorage"] as const) {
      try {
        const raw = window[name].getItem(key);
        if (raw) return raw;
      } catch {
        /* Continue without persistent storage. */
      }
    }
    return null;
  }
  function readValues(raw: string | null): Record<string, unknown> {
    try {
      const data: unknown = JSON.parse(raw ?? "null");
      return data && typeof data === "object"
        ? (data as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  const input = (name: string) =>
    tools.querySelector<HTMLSelectElement>("[data-reader-" + name + "]");
  const level = input("level");
  const explanation = input("explanation");
  const support = input("support");
  const scale = input("scale");
  const width = input("width");
  const spacing = input("spacing");
  const parallel = tools.querySelector<HTMLInputElement>(
    "[data-reader-parallel-toggle]",
  );
  const focus = tools.querySelector<HTMLInputElement>("[data-reader-focus]");
  const notices = tools.querySelector<HTMLElement>("[data-reader-messages]");
  const printLevel = root.querySelector<HTMLElement>(
    "[data-reader-print-level]",
  );
  const offline = tools.querySelector<HTMLElement>("[data-reader-offline]");
  const cached = readValues(local(toolsKey));
  const content = readValues(root.dataset.readerContent ?? null);
  const course = readValues(root.dataset.readerCourse ?? null);
  const materials = [
    ...root.querySelectorAll<HTMLElement>("[data-reader-material]"),
  ];

  function restore(select: HTMLSelectElement | null, value: unknown) {
    if (
      select &&
      typeof value === "string" &&
      [...select.options].some((entry) => entry.value === value)
    )
      select.value = value;
  }
  const request = new URLSearchParams(window.location.search);
  restore(level, request.get("material-level") ?? cached.level);
  const exactTranslation = request.get("material-translation");
  restore(scale, cached.scale);
  restore(width, cached.width);
  restore(spacing, cached.spacing);
  restore(explanation, request.get("material-language"));
  if (focus) focus.checked = cached.focus === true;
  if (parallel) parallel.checked = cached.parallel === true;

  function notify(action: LearningEvent["action"]) {
    if (typeof content.id !== "string" || typeof content.revision !== "number")
      return;
    const selected = level?.value;
    const detail: LearningEvent = {
      schemaVersion: 1,
      action,
      content: { id: content.id, revision: content.revision },
      ...(typeof course.id === "string" && typeof course.revision === "number"
        ? { course: { id: course.id, revision: course.revision } }
        : {}),
      ...(selected === "easy" ||
      selected === "standard" ||
      selected === "expert"
        ? { level: selected }
        : {}),
    };
    root.dispatchEvent(
      new CustomEvent(learningEventType, { detail, bubbles: true }),
    );
  }
  function apply() {
    const preferences = readPreferences(local(storageKey), choices);
    const mainLang =
      explanation?.value ||
      preferences.manual.explanationLocale ||
      preferences.automatic?.locale ||
      document.documentElement.lang;
    for (const group of root.querySelectorAll<HTMLElement>(
      "[data-reader-drawing]",
    )) {
      const versions = Array.from(
        group.querySelectorAll<HTMLElement>("[data-drawing-language]"),
      );
      const chosen =
        versions.find((row) => row.dataset.drawingLanguage === mainLang) ??
        versions.find(
          (row) => row.dataset.drawingLanguage === group.dataset.readerDrawing,
        );
      for (const row of versions) row.hidden = row !== chosen;
    }
    const supportLang = support?.value || preferences.manual.supportLocale;
    applyRecordLanguage(root, mainLang);
    document.documentElement.dataset.readerFocus = String(
      focus?.checked === true,
    );
    root.dataset.readerScale = scale?.value ?? "normal";
    root.dataset.readerWidth = width?.value ?? "normal";
    root.dataset.readerSpacing = spacing?.value ?? "normal";
    const selected = level?.value;
    let matches = false;
    let parallelFound = false;
    for (const material of materials) {
      const wanted = material.dataset.explanationLevel;
      material.hidden = Boolean(wanted && selected && wanted !== selected);
      if (!material.hidden && wanted) matches = true;
      const variants = [
        ...material.querySelectorAll<HTMLElement>("[data-reader-variant]"),
      ];
      if (!variants.length) continue;
      const exactMismatch = Boolean(
        exactTranslation &&
        location.hash === "#" + material.id &&
        !variants.some(
          (variant) =>
            variant.dataset.readerVariant === mainLang &&
            variant.dataset.materialRevision === exactTranslation,
        ),
      );
      const primary =
        variants.find(
          (item) =>
            item.dataset.readerVariant === mainLang &&
            (!exactTranslation ||
              location.hash !== "#" + material.id ||
              item.dataset.materialRevision === exactTranslation),
        ) ??
        variants.find(
          (item) =>
            item.dataset.readerVariant === material.dataset.readerOriginal,
        );
      const alignedLanguages =
        material.dataset.readerParallel?.split(",").filter(Boolean) ?? [];
      if (alignedLanguages.length && material.dataset.readerOriginal)
        alignedLanguages.push(material.dataset.readerOriginal);
      const side =
        parallel?.checked &&
        supportLang &&
        primary?.dataset.readerVariant &&
        alignedLanguages.includes(primary.dataset.readerVariant) &&
        alignedLanguages.includes(supportLang)
          ? variants.find(
              (item) =>
                item.dataset.readerVariant === supportLang && item !== primary,
            )
          : undefined;
      for (const variant of variants)
        variant.hidden = variant !== primary && variant !== side;
      for (const sublist of root.querySelectorAll<HTMLElement>(
        `[data-reader-toc-item="${CSS.escape(material.id)}"] [data-reader-toc-locale]`,
      )) {
        sublist.hidden = ![primary, side].some(
          (item) =>
            item?.dataset.readerVariant === sublist.dataset.readerTocLocale,
        );
      }
      const grid = material.querySelector<HTMLElement>(".lr-variants");
      if (grid) grid.dataset.parallel = String(Boolean(side));
      if (side && !material.hidden) parallelFound = true;
      const heading = material.querySelector<HTMLElement>(
        "[data-reader-heading]",
      );
      if (heading && primary) {
        heading.textContent =
          primary.dataset.readerTitle ?? heading.textContent;
        heading.lang = primary.lang;
        heading.dir = primary.dir;
      }
      const status = material.querySelector<HTMLElement>(
        "[data-reader-variant-status]",
      );
      if (status) {
        const labels = readValues(material.dataset.readerStatuses ?? null);
        const message = labels[mainLang];
        status.textContent =
          !exactMismatch && typeof message === "string"
            ? message
            : (root.dataset.readerNoTranslation ?? "");
        status.hidden = mainLang === material.dataset.readerOriginal;
      }
    }
    for (const item of root.querySelectorAll<HTMLElement>(
      "[data-reader-toc-level]",
    )) {
      item.hidden = Boolean(
        item.dataset.readerTocLevel &&
        selected &&
        item.dataset.readerTocLevel !== selected,
      );
    }
    if (printLevel)
      printLevel.textContent = level?.selectedOptions[0]?.textContent ?? "";
    if (notices)
      notices.textContent = [
        selected && !matches ? root.dataset.readerNoLevel : "",
        parallel?.checked && !parallelFound
          ? root.dataset.readerParallelUnavailable
          : "",
      ]
        .filter(Boolean)
        .join(" ");
  }
  tools.addEventListener("change", (event) => {
    const snapshot = JSON.stringify({
      schemaVersion: 1,
      level: level?.value || undefined,
      scale: scale?.value,
      width: width?.value,
      spacing: spacing?.value,
      parallel: parallel?.checked ?? false,
      focus: focus?.checked ?? false,
    });
    for (const name of ["localStorage", "sessionStorage"] as const) {
      try {
        window[name].setItem(toolsKey, snapshot);
        break;
      } catch {
        /* Local reading controls remain usable. */
      }
    }
    apply();
    if (event.target === level) notify("explanation-level");
  });
  for (const link of root.querySelectorAll("[data-reader-navigate]"))
    link.addEventListener("click", () => notify("navigate"));
  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null) apply();
  });
  function showOffline() {
    if (offline) offline.hidden = navigator.onLine;
  }
  window.addEventListener("online", showOffline);
  window.addEventListener("offline", showOffline);
  tools.hidden = false;
  showOffline();
  apply();
  notify("open");
}

if (!matchMedia("(max-width: 600px)").matches) {
  const outline = document.querySelector<HTMLDetailsElement>(
    "[data-reader-outline]",
  );
  if (outline) outline.open = true;
}
for (const root of document.querySelectorAll<HTMLElement>("[data-reading]"))
  initialize(root);
