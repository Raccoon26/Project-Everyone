import {
  languageChoice,
  lookupCountry,
  needsCountry,
  readPreferences,
  cleanValues,
  userFields,
  regions,
  availableCurricula,
  storageKey,
  type Preferences,
  type Field,
} from "../../../../packages/localization/src/preferences.ts";
import { formats } from "../../../../packages/localization/src/messages.ts";
import {
  localePath,
  routeLocale,
} from "../../../../packages/localization/src/routes.ts";

function load(raw?: string | null) {
  if (raw !== undefined) return readPreferences(raw, supported);
  for (const source of ["localStorage", "sessionStorage"] as const) {
    try {
      const saved = window[source].getItem(storageKey);
      if (saved) return readPreferences(saved, supported);
    } catch {
      /* Storage can be unavailable. */
    }
  }
  return readPreferences(null, supported);
}
function store(state: Preferences) {
  for (const source of ["localStorage", "sessionStorage"] as const) {
    try {
      window[source].setItem(storageKey, JSON.stringify(state));
      return source === "localStorage";
    } catch {
      /* Keep in memory if both fail. */
    }
  }
  return false;
}
function canCacheLocale() {
  for (const source of ["localStorage", "sessionStorage"] as const) {
    try {
      const key = storageKey + ":probe";
      window[source].setItem(key, "");
      window[source].removeItem(key);
      return true;
    } catch {
      /* Avoid repeated connection-country lookups when nothing can be retained. */
    }
  }
  return false;
}
const host = document.querySelector<HTMLElement>("[data-locale-config]");
const supported = (host?.dataset.supported ?? "ko,en").split(",");
const displayed = document.documentElement.lang;
const labels = formats(displayed);
const explicit = routeLocale(location.pathname, supported);
const browser = [...(navigator.languages ?? [])];
let state = load();
let revision = 0;

function go(locale: string, replace: boolean) {
  if (!supported.includes(locale) || (locale === displayed && !explicit))
    return;
  const href = localePath(
    location.pathname + location.search + location.hash,
    locale,
  );
  if (href === location.pathname + location.search + location.hash) return;
  performance.mark("portal-language-navigation");
  if (replace) location.replace(href);
  else location.assign(href);
}

function updateRegion() {
  const countryText = document.querySelector<HTMLElement>(
    "[data-current-region]",
  );
  if (countryText)
    countryText.textContent = state.manual.country
      ? labels.region(state.manual.country)
      : (countryText.dataset.international ?? "");
}
const form = document.querySelector<HTMLFormElement>(
  "[data-localization-form]",
);
const options = (field: Field) =>
  form?.elements.namedItem(field) as HTMLSelectElement | null;
const notice = form?.querySelector<HTMLElement>("[data-preference-status]");
function report(kind: "saved" | "unsaved" | "adjusted" | "reset") {
  if (notice) notice.textContent = notice.dataset[kind] ?? "";
}
function setOptions(
  select: HTMLSelectElement | null,
  entries: [string, string][],
  value?: string,
) {
  if (!select) return;
  const placeholder = select.options[0]!.textContent ?? "";
  select.replaceChildren(
    new Option(placeholder, ""),
    ...entries.map(([key, label]) => new Option(label, key)),
  );
  select.value = value ?? "";
  select.disabled = !entries.length;
}
function updateForm() {
  updateRegion();
  if (!form) return;
  for (const field of userFields) {
    const input = options(field);
    if (input) input.value = state.manual[field] ?? "";
  }
  const display = options("displayLocale");
  if (display) display.value = displayed;
  const explanation = options("explanationLocale");
  if (explanation && !state.manual.explanationLocale)
    explanation.value = languageChoice({
      setting: state,
      supported,
      explicit,
      browser,
    }).explanationLocale;
  const notes = form.querySelector<HTMLElement>("[data-region-status]");
  const divisions = Object.entries(
    regions.subdivisions[state.manual.country ?? ""] ?? {},
  );
  const curricula = availableCurricula(state.manual);
  setOptions(options("subdivision"), divisions, state.manual.subdivision);
  setOptions(
    options("curriculumId"),
    curricula.map(({ id, name }) => [id, name]),
    state.manual.curriculumId,
  );
  setOptions(
    options("curriculumYear"),
    (
      curricula.find(({ id }) => id === state.manual.curriculumId)?.years ?? []
    ).map((year) => [String(year), labels.number(year)]),
    state.manual.curriculumYear,
  );
  if (notes)
    notes.textContent = [
      state.manual.country && !divisions.length && notes.dataset.noSubdivisions,
      !curricula.length && notes.dataset.noCurricula,
    ]
      .filter(Boolean)
      .join(" ");
  const auto = form.elements.namedItem("autoEnabled");
  if (auto instanceof HTMLInputElement) auto.checked = state.autoEnabled;
}
function choose(locale: string) {
  if (!supported.includes(locale)) return;
  revision++;
  state.manual.displayLocale = locale;
  report(store(state) ? "saved" : "unsaved");
  go(locale, false);
}
for (const link of document.querySelectorAll<HTMLAnchorElement>(
  "[data-language-choice]",
)) {
  link.addEventListener("click", (event) => {
    if (
      event.button ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey ||
      event.defaultPrevented
    )
      return;
    const choice = link.dataset.languageChoice;
    if (!choice || !supported.includes(choice)) return;
    event.preventDefault();
    choose(choice);
  });
}
if (form) {
  form.inert = false;
  form.removeAttribute("aria-disabled");
  form.addEventListener("submit", (event) => event.preventDefault());
  form.addEventListener("change", (event) => {
    const field = event.target;
    if (!(
      field instanceof HTMLSelectElement || field instanceof HTMLInputElement
    ))
      return;
    revision++;
    if (field.name === "displayLocale") {
      choose(field.value);
      return;
    }
    if (field instanceof HTMLInputElement && field.name === "autoEnabled") {
      state.autoEnabled = field.checked;
    } else {
      const name = userFields.find((key) => key === field.name);
      if (!name) return;
      const before = { ...state.manual };
      state.manual = cleanValues({ ...before, [name]: field.value }, supported);
      const changedScope = [
        "subdivision",
        "curriculumId",
        "curriculumYear",
      ].some(
        (key) =>
          key !== name && before[key as Field] && !state.manual[key as Field],
      );
      if (changedScope) {
        const saved = store(state);
        report(saved ? "adjusted" : "unsaved");
        updateForm();
        return;
      }
    }
    report(store(state) ? "saved" : "unsaved");
    updateForm();
  });
  form
    .querySelector("[data-reset-automatic]")
    ?.addEventListener("click", () => {
      revision++;
      delete state.automatic;
      report(store(state) ? "reset" : "unsaved");
    });
}
window.addEventListener("storage", (event) => {
  if (event.key !== null && event.key !== storageKey) return;
  revision++;
  state = load(event.newValue);
  updateForm();
  if (
    !explicit &&
    state.manual.displayLocale &&
    !host?.hasAttribute("data-localized-recovery")
  )
    go(state.manual.displayLocale, true);
});
updateForm();
async function bootstrap() {
  if (host?.hasAttribute("data-localized-recovery") || explicit || !host)
    return;
  const started = revision;
  const boot = async () => {
    if (started !== revision) return;
    state = load();
    const required =
      needsCountry(state, supported, explicit) && canCacheLocale();
    const country = required
      ? await lookupCountry(fetch.bind(window))
      : undefined;
    if (started !== revision) return;
    const choice = languageChoice({
      setting: state,
      supported,
      browser,
      country,
    });
    if (
      required &&
      (choice.source === "country" ||
        choice.source === "browser" ||
        choice.source === "default")
    ) {
      state.automatic = { locale: choice.locale, source: choice.source };
      store(state);
    }
    performance.mark("portal-language-resolved");
    go(choice.locale, true);
  };
  if (navigator.locks) await navigator.locks.request(storageKey, boot);
  else await boot();
}
void bootstrap();
