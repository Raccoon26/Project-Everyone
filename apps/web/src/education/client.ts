import {
  educationAsset,
  editionKey,
  type Edition,
  type EducationKind,
  type EducationList,
  type EducationLocator,
} from "../../../../packages/content-schema/src/education-view.ts";
import type { educationLabels } from "./labels.ts";
import { renderComparison, renderEdition } from "./view.ts";

const fields = [
  "country",
  "region",
  "page",
  "stage",
  "subject",
  "level",
  "edition",
] as const;
type Selection = Record<(typeof fields)[number], string>;

async function checked<T>(
  locator: EducationLocator,
  signal: AbortSignal,
): Promise<T> {
  if (
    !/^[a-f0-9]{64}$/u.test(locator.sha256) ||
    !Number.isSafeInteger(locator.bytes) ||
    locator.bytes < 2 ||
    locator.bytes > 2 * 1024 * 1024
  )
    throw new Error("Invalid edition locator");
  const response = await fetch(educationAsset(locator), {
    signal,
    credentials: "omit",
    redirect: "error",
  });
  if (!response.ok || !response.body) throw new Error("Edition unavailable");
  const stream = response.body.getReader();
  const bytes = new Uint8Array(locator.bytes);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await stream.read();
      if (done) break;
      if (offset + value.length > locator.bytes)
        throw new Error("Oversized edition");
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally {
    await stream.cancel().catch(() => undefined);
  }
  if (offset !== locator.bytes) throw new Error("Unexpected edition size");
  const fingerprint = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  if (fingerprint !== locator.sha256)
    throw new Error("Edition digest mismatch");
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

const root = document.querySelector<HTMLElement>(
  "[data-education][data-index]",
);
if (root) mount(root);

function mount(root: HTMLElement) {
  const directory = JSON.parse(root.dataset.index!) as Record<
    string,
    EducationLocator[]
  >;
  const kind = root.dataset.kind as EducationKind;
  const t = JSON.parse(root.dataset.text!) as ReturnType<
    typeof educationLabels
  >;
  const prefix = root.dataset.prefix!;
  const locale = document.documentElement.lang;
  const regionNames = new Intl.DisplayNames([locale], { type: "region" });
  const regions = Object.keys(directory).sort();
  const countries = [...new Set(regions.map((area) => area.split("-")[0]!))];
  const sides = [
    ...root.querySelectorAll<HTMLFieldSetElement>("[data-edition-side]"),
  ];
  const status = root.querySelector<HTMLElement>("[data-education-status]")!;
  const compare = root.querySelector<HTMLElement>("[data-education-compare]")!;
  const asOf = root.querySelector<HTMLInputElement>("[name=asOf]")!;
  const loaded: Array<Edition | undefined> = [];
  const selections: Selection[] = [];
  const active: Array<AbortController | undefined> = [];
  const invalid = new Set<number>();
  const select = (side: number, field: keyof Selection) =>
    sides[side]!.querySelector<HTMLSelectElement>(`[name=${field}]`)!;
  const values = (side: number) =>
    Object.fromEntries(
      fields.map((field) => [field, select(side, field).value]),
    ) as Selection;
  function options(
    node: HTMLSelectElement,
    entries: [string, string][],
    previous: string,
    empty?: string,
  ) {
    node.replaceChildren(
      ...(empty ? [new Option(empty, "")] : []),
      ...entries.map(([value, text]) => new Option(text, value)),
    );
    if (entries.some(([value]) => value === previous)) node.value = previous;
    node.disabled = !entries.length;
  }
  function redraw() {
    for (const [index, row] of loaded.entries())
      if (row)
        renderEdition(
          sides[index]!.querySelector("[data-edition-output]")!,
          row,
          asOf.value || root.dataset.date!,
          prefix,
          t,
        );
    renderComparison(compare, loaded[0], loaded[1], t);
    status.textContent = invalid.size ? t.error : "";
  }
  function writeUrl() {
    const url = new URL(location.href);
    for (const [side, state] of selections.entries()) {
      const suffix = side ? "2" : "";
      for (const [name, val] of Object.entries({
        territory: state.region || state.country,
        page: state.page,
        stage: state.stage,
        subject: state.subject,
        level: state.level,
        edition: state.edition,
      })) {
        if (val) url.searchParams.set(name + suffix, val);
        else url.searchParams.delete(name + suffix);
      }
    }
    if (asOf.value) url.searchParams.set("asOf", asOf.value);
    else url.searchParams.delete("asOf");
    if (location.href !== url.href) history.pushState(null, "", url);
  }
  async function update(side: number, state: Selection, fromUrl = false) {
    selections[side] = state;
    active[side]?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    active[side] = controller;
    loaded[side] = undefined;
    invalid.delete(side);
    const output = sides[side]!.querySelector<HTMLElement>(
      "[data-edition-output]",
    )!;
    output.replaceChildren();
    redraw();
    options(
      select(side, "country"),
      countries.map((code) => [
        code,
        code === "international"
          ? t.international
          : (regionNames.of(code) ?? code),
      ]),
      state.country,
      t.all,
    );
    const allowed = regions.filter(
      (area) => area === state.country || area.startsWith(state.country + "-"),
    );
    const region = select(side, "region");
    options(
      region,
      allowed.map((code) => [
        code,
        code === state.country
          ? code === "international"
            ? t.international
            : t.country
          : code,
      ]),
      state.region,
    );
    const page = select(side, "page");
    const entries = directory[region.value] ?? [];
    options(
      page,
      entries.map((_, index) => [String(index + 1), String(index + 1)]),
      state.page,
    );
    if (!fromUrl) {
      selections[side] = { ...state, region: region.value, page: page.value };
      writeUrl();
    }
    for (const field of ["stage", "subject", "level", "edition"] as const)
      options(
        select(side, field),
        [],
        "",
        field === "edition" ? t.none : t.all,
      );
    const locator = entries[Number(page.value) - 1];
    if (!locator) {
      if (fromUrl && state.edition) {
        invalid.add(side);
        redraw();
      }
      return;
    }
    try {
      const list = await checked<EducationList>(locator, signal);
      if (signal.aborted) return;
      const stage = select(side, "stage"),
        subject = select(side, "subject"),
        level = select(side, "level");
      const unique = (items: string[]): [string, string][] =>
        [...new Set(items)].sort().map((value) => [value, value]);
      options(
        stage,
        unique(list.map((item) => item.stage)),
        state.stage,
        t.all,
      );
      options(
        subject,
        unique(list.flatMap((item) => item.subjects)),
        state.subject,
        t.all,
      );
      options(
        level,
        unique(list.flatMap((item) => item.levels.map(String))),
        state.level,
        t.all,
      );
      const filtered = list.filter(
        (item) =>
          (!stage.value || stage.value === item.stage) &&
          (!subject.value || item.subjects.includes(subject.value)) &&
          (!level.value || item.levels.includes(Number(level.value))),
      );
      const choice = select(side, "edition");
      options(
        choice,
        filtered.map(({ label, year }) => [
          editionKey(label),
          `${label.title} · ${year} · ${t.revision} ${label.revision}`,
        ]),
        state.edition,
        t.none,
      );
      const selected = filtered.find(
        ({ label }) => editionKey(label) === choice.value,
      );
      if (selected) {
        const row = await checked<Edition>(selected.detail, signal);
        if (signal.aborted) return;
        if (row.kind !== kind || editionKey(row) !== choice.value)
          throw new Error("Unexpected edition identity");
        loaded[side] = row;
      } else if (fromUrl && state.edition) invalid.add(side);
    } catch {
      if (!signal.aborted) invalid.add(side);
    }
    if (!signal.aborted) redraw();
  }
  function restore() {
    const url = new URL(location.href);
    const date = url.searchParams.get("asOf");
    asOf.value =
      date && /^\d{4}-\d{2}-\d{2}$/u.test(date) ? date : root.dataset.date!;
    for (const [side, pane] of sides.entries()) {
      const suffix = side ? "2" : "";
      const area = url.searchParams.get("territory" + suffix) ?? "";
      void update(
        side,
        {
          country: area.split("-")[0]!,
          region: area,
          page: url.searchParams.get("page" + suffix) ?? "1",
          stage: url.searchParams.get("stage" + suffix) ?? "",
          subject: url.searchParams.get("subject" + suffix) ?? "",
          level: url.searchParams.get("level" + suffix) ?? "",
          edition: url.searchParams.get("edition" + suffix) ?? "",
        },
        true,
      );
      pane.dataset.ready = "true";
    }
  }
  for (const [side, pane] of sides.entries())
    pane.addEventListener("change", (event) => {
      if (!(event.target instanceof HTMLSelectElement)) return;
      const next = values(side);
      if (event.target.name === "country") next.region = "";
      if (["country", "region"].includes(event.target.name)) next.page = "1";
      if (["country", "region", "page"].includes(event.target.name)) {
        next.stage = "";
        next.subject = "";
        next.level = "";
      }
      if (event.target.name !== "edition") next.edition = "";
      void update(side, next);
    });
  asOf.addEventListener("change", () => {
    writeUrl();
    redraw();
  });
  addEventListener("popstate", restore);
  restore();
}
