import { bankData, bankPage } from "../assessment/bank-client.ts";
import { diagnostic } from "../beta/diagnostics.ts";
import {
  keyText,
  type BankCatalog,
  type QuestionRow,
} from "../../../../packages/assessment-engine/src/contracts.ts";
import { questionTypes } from "../../../../packages/content-schema/src/questions.ts";
import { languageRegistry } from "../../../../packages/localization/src/routes.ts";
import {
  selectQuestions,
  sheetTotal,
  sheetLimit,
  type PrintCatalog,
  type PrintUnit,
} from "../../../../packages/planning-engine/src/printing.ts";
import {
  element,
  chapter,
  printAsset,
  studentQuestion,
  studyAnswer,
} from "./material.ts";
import type { PrintLabels } from "./labels.ts";

type Candidate = (
  { mode: "book"; item: PrintUnit } | { mode: "exam"; item: QuestionRow }
) & { group: string; page: number };
type Selected = Candidate & { points: number };
const key = (row: Candidate) => keyText(row.item.key);
const btn = (text: string, task: () => void) => {
  const node = element("button", text);
  node.type = "button";
  node.className = "ds-button";
  node.addEventListener("click", task);
  return node;
};
const root = document.querySelector<HTMLElement>(
  "[data-print-studio][data-print-enabled=yes]",
);
if (root) mount(root);

function mount(root: HTMLElement) {
  const l = JSON.parse(root.dataset.labels!) as PrintLabels;
  const filters = root.querySelector<HTMLFormElement>("[data-print-filters]")!;
  const settings = root.querySelector<HTMLFormElement>(
    "[data-print-settings]",
  )!;
  const matches = root.querySelector<HTMLOListElement>("[data-print-matches]")!;
  const selected = root.querySelector<HTMLOListElement>(
    "[data-print-selected]",
  )!;
  const output = root.querySelector<HTMLElement>("[data-print-document]")!;
  const status = root.querySelector<HTMLElement>("[data-print-status]")!;
  const random = root.querySelector<HTMLButtonElement>("[data-print-random]")!;
  const exportButton = root.querySelector<HTMLButtonElement>(
    "[data-print-export]",
  )!;
  const answers = root.querySelector<HTMLButtonElement>(
    "[data-print-answers]",
  )!;
  const field = (form: HTMLFormElement, name: string) =>
    form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
  const value = (name: string) => field(filters, name).value.trim();
  const select = (name: string) => field(filters, name) as HTMLSelectElement;
  const list = { book: [] as Selected[], exam: [] as Selected[] };
  const draftKey = "project-everyone:print-selection:v1";
  const mode = () => (value("mode") === "exam" ? "exam" : "book");
  let catalog: PrintCatalog | undefined;
  let bank: BankCatalog | undefined;
  let candidates: Candidate[] = [];
  let loadSequence = 0;
  let generation = 0;
  let busy = false;
  function invalidate() {
    generation++;
    exportButton.disabled = true;
    output.hidden = true;
    output.replaceChildren();
  }
  for (const lang of Object.keys(languageRegistry))
    select("language").add(new Option(lang, lang));
  for (const type of questionTypes) select("type").add(new Option(type, type));
  const query = new URL(location.href).searchParams;
  if (query.get("mode") === "exam") select("mode").value = "exam";
  for (const name of ["curriculum", "course", "unit", "territory"])
    field(filters, name).value = (query.get(name) ?? "").slice(0, 120);

  function selection(focus?: string, action?: string) {
    const items = list[mode()];
    selected.replaceChildren();
    for (const [index, row] of items.entries()) {
      const li = element("li");
      const id = key(row);
      li.dataset.key = id;
      li.append(element("span", `${row.item.title} · ${id} `));
      for (const [label, offset] of [
        [l.up, -1],
        [l.down, 1],
      ] as const) {
        const control = btn(label, () => {
          [items[index], items[index + offset]] = [items[index + offset]!, row];
          invalidate();
          selection(id, label);
        });
        control.disabled = !items[index + offset];
        control.dataset.action = label;
        control.setAttribute("aria-label", `${label} · ${row.item.title}`);
        li.append(control);
      }
      if (row.mode === "exam") {
        const label = element("label", l.points + " ");
        const points = element("input");
        points.className = "ds-control";
        points.type = "number";
        points.min = "0.01";
        points.max = "100000";
        points.step = "0.01";
        points.required = true;
        points.value = String(row.points);
        points.addEventListener("input", () => {
          row.points = points.valueAsNumber;
          invalidate();
        });
        label.append(points);
        li.append(label);
      }
      const remove = btn(l.remove, () => {
        items.splice(index, 1);
        invalidate();
        selection(
          items[Math.min(index, items.length - 1)] &&
            key(items[Math.min(index, items.length - 1)]!),
          l.remove,
        );
        if (!items.length) filters.querySelector("button")?.focus();
      });
      remove.dataset.action = l.remove;
      remove.setAttribute("aria-label", `${l.remove} · ${row.item.title}`);
      li.append(remove);
      selected.append(li);
    }
    if (focus) {
      const li = [...selected.children].find(
        (item) => (item as HTMLElement).dataset.key === focus,
      );
      const controls = [
        ...(li?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ??
          []),
      ];
      (
        controls.find((control) => control.dataset.action === action) ??
        controls[0]
      )?.focus();
    }
  }
  const matchId = (input: string, id: string, exact: string) =>
    !input || input === id || input === exact;
  const matchTerritory = (input: string, actual: string | undefined) =>
    !input || actual === input || !!actual?.startsWith(input + "-");
  const area = (scope: QuestionRow["facets"]["scope"]) =>
    scope.kind === "subdivision"
      ? scope.subdivision
      : scope.kind === "country"
        ? scope.country
        : undefined;
  function questionMatches({
    facets,
    assessmentPolicies,
    translations,
  }: QuestionRow) {
    const curriculum = value("curriculum"),
      territory = value("territory").toUpperCase();
    const geo =
      matchTerritory(territory, area(facets.scope)) &&
      (!curriculum ||
        facets.curricula.some((item) => keyText(item) === curriculum));
    const policyMatch = assessmentPolicies?.some(
      (policy) =>
        matchTerritory(territory, area(policy.scope)) &&
        (!curriculum ||
          (!!policy.curriculum && keyText(policy.curriculum) === curriculum)),
    );
    return (
      (geo || !!policyMatch) &&
      (value("discipline") === "all" ||
        facets.disciplines.includes(value("discipline"))) &&
      (!value("level") || facets.level === Number(value("level"))) &&
      (!value("language") ||
        facets.locale === value("language") ||
        translations?.includes(value("language"))) &&
      (!value("type") || facets.type === value("type")) &&
      (!value("difficulty") || facets.difficulty === value("difficulty")) &&
      (!value("unit") ||
        [...facets.units, ...(facets.concepts ?? [])].some((item) =>
          matchId(value("unit"), item.id, keyText(item)),
        )) &&
      (!value("course") ||
        facets.courses.some((item) =>
          matchId(value("course"), item.id, keyText(item)),
        ))
    );
  }
  async function bookPage(group: string, page: number) {
    catalog ??= JSON.parse(
      await printAsset("/print-data/catalog.json"),
    ) as PrintCatalog;
    if (
      catalog.version !== 1 ||
      !catalog.release ||
      (bank && bank.release !== catalog.release)
    )
      throw new Error("Print release mismatch");
    const file = Object.hasOwn(catalog.chapters, group)
      ? catalog.chapters[group]?.[page - 1]
      : undefined;
    return file
      ? (JSON.parse(await printAsset(file.path, file)) as PrintUnit[])
      : [];
  }
  async function load() {
    const serial = ++loadSequence;
    matches.replaceChildren();
    status.textContent = "";
    try {
      const kind = mode(),
        group = value("discipline"),
        page = Number(value("page"));
      const curriculum = value("curriculum"),
        course = value("course"),
        unit = value("unit"),
        level = value("level"),
        territory = value("territory").toUpperCase();
      if (curriculum && !/^curriculum:[a-z0-9-]+@[1-9]\d*$/u.test(curriculum))
        throw new Error("Exact curriculum revision required");
      if (kind === "book") {
        const rows = await bookPage(group, page);
        if (serial !== loadSequence) return;
        candidates = rows
          .filter(
            (row) =>
              matchId(course, row.course.id, keyText(row.course)) &&
              matchId(unit, row.key.id, keyText(row.key)) &&
              matchTerritory(territory, row.territory) &&
              (!level || row.level === Number(level)) &&
              (!curriculum ||
                row.curricula.some((item) => keyText(item) === curriculum)),
          )
          .map((item) => ({ mode: "book", item, group, page }));
      } else {
        bank ??= await bankData<BankCatalog>();
        if (
          bank.version !== 1 ||
          !bank.asOf ||
          (catalog && bank.release !== catalog.release)
        )
          throw new Error("Bank release mismatch");
        const shard = await bankPage(bank, page, group);
        if (serial !== loadSequence) return;
        candidates = (shard?.fixed ?? [])
          .filter(questionMatches)
          .map((item) => ({ mode: "exam", item, group, page }));
      }
      for (const row of candidates) {
        const li = element("li");
        const title = element("bdi", row.item.title);
        title.lang =
          row.mode === "book" ? row.item.locale : row.item.facets.locale;
        const add = btn(l.add, () => {
          const collection = list[row.mode];
          if (
            collection.length >= sheetLimit ||
            collection.some(
              (item) =>
                key(item) === key(row) ||
                (item.mode === "exam" &&
                  row.mode === "exam" &&
                  (item.item.key.id === row.item.key.id ||
                    item.item.signature === row.item.signature)),
            )
          )
            return;
          collection.push({ ...row, points: 1 });
          invalidate();
          selection();
        });
        add.setAttribute("aria-label", `${l.add} · ${row.item.title}`);
        li.append(
          title,
          ` · ${key(row)}${row.mode === "book" ? ` · ${row.item.courseTitle}` : ""} `,
          add,
        );
        matches.append(li);
      }
      status.textContent = `${l.loaded} · ${page} · ${candidates.length}`;
    } catch {
      if (serial === loadSequence) status.textContent = l.error;
    }
  }

  async function preview(answer = false) {
    if (busy) return;
    const kind = mode();
    if (answer && kind !== "exam") return;
    const items = list[kind].slice();
    if (!items.length) {
      status.textContent = l.empty;
      return;
    }
    invalidate();
    busy = true;
    const serial = generation;
    const options = new FormData(settings);
    const title = String(
      options.get("title") || (kind === "book" ? l.book : l.exam),
    );
    const language = value("language");
    try {
      const paper = options.get("paper") === "letter" ? "letter" : "a4";
      output.dataset.paper = paper;
      const cover = element("header");
      if (kind === "book") cover.className = "print-cover";
      if (root.dataset.review === "yes")
        cover.append(element("p", l.reviewMark), element("p", l.pending));
      cover.append(
        element("h2", answer ? `${l.answer} · ${title}` : title),
        element(
          "p",
          [
            catalog?.release ?? bank?.release,
            ...(kind === "exam" ? [value("curriculum")] : []),
          ]
            .filter(Boolean)
            .join(" · "),
        ),
      );
      const documentBody = document.createDocumentFragment();
      documentBody.append(cover);
      if (kind === "book") {
        const contents = element("ol");
        cover.append(element("h3", l.contents), contents);
        for (const [index, row] of items.entries()) {
          if (row.mode !== "book") continue;
          const section = await chapter(
            row.item,
            {
              language,
              depth: value("depth"),
              examples: options.has("examples"),
              resources: options.has("resources"),
              figures: options.has("figures"),
            },
            l,
          );
          section.id = "print-chapter-" + (index + 1);
          if (row.item.curricula.length)
            section.prepend(
              element("p", row.item.curricula.map(keyText).join(" · ")),
            );
          const link = element("a", row.item.title);
          link.href = "#" + section.id;
          const li = element("li");
          li.append(link);
          contents.append(li);
          documentBody.append(section);
        }
      } else {
        const rows = items.flatMap((row) =>
          row.mode === "exam" ? [{ item: row.item, points: row.points }] : [],
        );
        if (rows.some(({ item }) => !questionMatches(item))) {
          status.textContent = l.incomplete;
          return;
        }
        const minutes = Number(options.get("minutes"));
        if (!Number.isInteger(minutes) || minutes < 0 || minutes > 720)
          throw new Error("Invalid time");
        cover.append(
          element(
            "p",
            `${rows.length} · ${minutes} ${l.minutesUnit} · ${l.total} ${sheetTotal(
              rows.map((row) => row.item),
              rows.map((row) => row.points),
            )}`,
          ),
        );
        if (!answer && options.has("nameLine"))
          cover.append(element("p", l.nameLine));
        for (const [index, row] of rows.entries()) {
          const question = element("section");
          question.className = "print-question";
          question.append(
            element("h3", `${index + 1}. ${row.item.title}`),
            element(
              "p",
              `${keyText(row.item.key)} · ${l.points} ${row.points}`,
            ),
          );
          if (answer) {
            const policy = row.item.assessmentPolicies?.[0];
            const approved =
              !value("curriculum") ||
              (!!policy?.curriculum &&
                keyText(policy.curriculum) === value("curriculum"));
            question.append(await studyAnswer(row.item, approved, l, language));
          } else question.append(await studentQuestion(row.item, language, l));
          documentBody.append(question);
        }
      }
      if (serial !== generation) return;
      output.replaceChildren(documentBody);
      output.hidden = false;
      exportButton.disabled = false;
      status.textContent = l.checked;
      output.focus();
    } catch {
      if (serial === generation) {
        diagnostic("reference", "unavailable");
        status.textContent = l.error;
      }
    } finally {
      busy = false;
    }
  }

  function syncMode() {
    for (const control of root.querySelectorAll<HTMLElement>(
      "[data-book-control]",
    ))
      control.hidden = mode() !== "book";
    for (const control of root.querySelectorAll<HTMLElement>(
      "[data-exam-control]",
    ))
      control.hidden = mode() !== "exam";
    answers.hidden = mode() !== "exam";
    random.hidden = answers.hidden;
    selection();
  }
  filters.addEventListener("submit", (event) => {
    event.preventDefault();
    void load();
  });
  filters.addEventListener("change", (event) => {
    invalidate();
    if (
      event.target === select("mode") ||
      event.target === select("discipline")
    )
      field(filters, "page").value = "1";
    syncMode();
    void load();
  });
  settings.addEventListener("input", invalidate);
  settings.addEventListener("submit", (event) => {
    event.preventDefault();
    void preview();
  });
  answers.addEventListener("click", () => {
    if (settings.reportValidity()) void preview(true);
  });
  exportButton.addEventListener("click", () => {
    const serial = generation;
    if (output.hidden) return;
    void Promise.all(
      [...output.querySelectorAll("img")].map((img) => img.decode()),
    )
      .then(() => {
        if (serial === generation && !output.hidden) window.print();
      })
      .catch(() => {
        status.textContent = l.error;
      });
  });
  random.addEventListener("click", () => {
    try {
      const count = Number(field(settings, "count").value);
      const rows = selectQuestions(
        candidates.flatMap((row) => (row.mode === "exam" ? [row.item] : [])),
        count,
        Number(field(settings, "seed").value),
      );
      if (rows.length < count) {
        status.textContent = l.incomplete;
        return;
      }
      list.exam = rows.map((item) => ({
        mode: "exam",
        item,
        points: 1,
        group: value("discipline"),
        page: Number(value("page")),
      }));
      invalidate();
      selection();
    } catch {
      status.textContent = l.error;
    }
  });
  root.querySelector("[data-print-save]")?.addEventListener("click", () => {
    try {
      const kind = mode(),
        release = kind === "book" ? catalog?.release : bank?.release;
      if (!release || !list[kind].length || !settings.reportValidity()) return;
      const entries = list[kind].map(({ item, group, page, points }) => ({
        key: keyText(item.key),
        course: "file" in item ? keyText(item.course) : undefined,
        group,
        page,
        points,
      }));
      const options = Object.fromEntries(new FormData(settings));
      localStorage.setItem(
        draftKey,
        JSON.stringify({
          kind,
          release,
          entries,
          options,
          language: value("language"),
          depth: value("depth"),
          curriculum: value("curriculum"),
        }),
      );
      status.textContent = l.saved;
    } catch {
      status.textContent = l.error;
    }
  });
  root.querySelector("[data-print-restore]")?.addEventListener("click", () => {
    void (async () => {
      try {
        const raw = localStorage.getItem(draftKey);
        if (!raw || raw.length > 60000) throw new Error("Draft unavailable");
        const draft = JSON.parse(raw) as {
          kind: "book" | "exam";
          release: string;
          entries: {
            key: string;
            course?: string;
            group: string;
            page: number;
            points: number;
          }[];
          options: Record<string, string>;
          language: string;
          depth: string;
          curriculum: string;
        };
        if (
          !["book", "exam"].includes(draft.kind) ||
          !Array.isArray(draft.entries) ||
          !draft.entries.length ||
          draft.entries.length > sheetLimit
        )
          throw new Error("Invalid draft");
        if (draft.kind === "book") await bookPage("all", 0);
        else bank ??= await bankData<BankCatalog>();
        if (
          draft.release !==
          (draft.kind === "book" ? catalog?.release : bank?.release)
        )
          throw new Error("Draft release unavailable");
        const restored: Selected[] = [];
        const pages = new Map<string, (PrintUnit | QuestionRow)[]>();
        for (const entry of draft.entries) {
          if (
            !/^([a-z][a-z0-9-]*:[a-z0-9-]+)@[1-9]\d*$/u.test(entry.key) ||
            !/^(all|discipline:[a-z0-9-]+)$/u.test(entry.group) ||
            !Number.isSafeInteger(entry.page) ||
            entry.page < 1 ||
            !Number.isFinite(entry.points)
          )
            throw new Error("Invalid selection");
          const pageKey = `${entry.group}/${entry.page}`;
          const rows =
            pages.get(pageKey) ??
            (draft.kind === "book"
              ? await bookPage(entry.group, entry.page)
              : ((await bankPage(bank!, entry.page, entry.group))?.fixed ??
                []));
          pages.set(pageKey, rows);
          const item = rows.find(
            (row) =>
              keyText(row.key) === entry.key &&
              (!("file" in row) || keyText(row.course) === entry.course),
          );
          if (!item || restored.some((row) => key(row) === entry.key))
            throw new Error("Exact material unavailable");
          const metadata = {
            group: entry.group,
            page: entry.page,
            points: entry.points,
          };
          restored.push(
            "file" in item
              ? { mode: "book", item, ...metadata }
              : { mode: "exam", item, ...metadata },
          );
        }
        if (draft.kind === "exam")
          sheetTotal(
            restored.flatMap((row) => (row.mode === "exam" ? [row.item] : [])),
            restored.map((row) => row.points),
          );
        invalidate();
        select("mode").value = draft.kind;
        for (const name of ["language", "depth", "curriculum"] as const)
          if (typeof draft[name] === "string")
            field(filters, name).value = draft[name].slice(0, 120);
        for (const name of [
          "title",
          "paper",
          "minutes",
          "count",
          "seed",
          "examples",
          "resources",
          "figures",
          "nameLine",
        ]) {
          const control = field(settings, name);
          const stored = draft.options?.[name];
          if (
            control instanceof HTMLInputElement &&
            control.type === "checkbox"
          )
            control.checked = stored === "on";
          else if (typeof stored === "string")
            control.value = stored.slice(0, 120);
        }
        list[draft.kind] = restored;
        syncMode();
        status.textContent = l.restored;
      } catch {
        status.textContent = l.error;
      }
    })();
  });
  syncMode();
  void bookPage("all", 0)
    .then(() => {
      for (const { id, title } of catalog!.disciplines)
        select("discipline").add(new Option(title, id));
      select("discipline").value =
        query.get("discipline") &&
        [...select("discipline").options].some(
          (option) => option.value === query.get("discipline"),
        )
          ? query.get("discipline")!
          : "all";
    })
    .catch(() => undefined)
    .finally(() => {
      void load();
    });
}
