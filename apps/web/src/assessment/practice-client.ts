import { diagnostic } from "../beta/diagnostics.ts";
import { checkPackedReview } from "./packed-client.ts";
import {
  bankBytes,
  bankData as data,
  bankPage,
  locateReview,
} from "./bank-client.ts";
import { setupAudio } from "../learning/audio-client.ts";
import {
  practiceContext,
  practiceProgress,
  type StudyState,
} from "../progress/practice.ts";
import { localProgress, notice } from "../progress/local.ts";
import type { ProgressMessages } from "../progress/labels.ts";
import type { RecordOf } from "../../../../packages/progress-engine/src/model.ts";
import { sameData } from "../../../../packages/progress-engine/src/progress.ts";
import type {
  BankCatalog,
  IndexPage,
  Prompt,
  Rule,
  Response,
  Selection,
  Session,
} from "../../../../packages/assessment-engine/src/contracts.ts";
import {
  keyText,
  sameKey,
} from "../../../../packages/assessment-engine/src/contracts.ts";
import { shuffle } from "../../../../packages/assessment-engine/src/random.ts";
import {
  matches,
  maxAnswerLength,
  selectQuestions,
  startSession,
  storeResponse,
} from "../../../../packages/assessment-engine/src/session.ts";
import { recommend } from "../../../../packages/review-engine/src/recommend.ts";
import { sameRegion } from "../../../../packages/progress-engine/src/review.ts";

function element<T extends HTMLElement>(
  container: ParentNode,
  selector: string,
) {
  const item = container.querySelector<T>(selector);
  if (!item) throw new Error("Missing practice control " + selector);
  return item;
}
function create<K extends keyof HTMLElementTagNameMap>(tag: K, label?: string) {
  const node = document.createElement(tag);
  if (label) node.textContent = label;
  return node;
}
async function init(root: HTMLElement) {
  const form = element<HTMLFormElement>(root, "[data-bank-form]");
  const availability = element(root, "[data-bank-availability]");
  const status = element(root, "[data-bank-status]");
  const sessionPane = element(root, "[data-bank-session]");
  const promptPane = element(root, "[data-bank-prompt]");
  const language = element(root, "[data-bank-language]");
  const heading = element(root, "[data-bank-heading]");
  const fields = element(root, "[data-bank-fields]");
  const fieldset = element<HTMLFieldSetElement>(root, "[data-bank-answer]");
  const steps = element(root, "[data-bank-steps]");
  const progress = element(root, "[data-bank-progress]");
  const responseLabel = element(root, "[data-bank-response]");
  const previous = element<HTMLButtonElement>(root, "[data-bank-previous]");
  const next = element<HTMLButtonElement>(root, "[data-bank-next]");
  const review = element<HTMLButtonElement>(root, "[data-bank-review]");
  const submit = element<HTMLButtonElement>(root, "[data-bank-submit]");
  const resume = element<HTMLButtonElement>(root, "[data-bank-resume]");
  const reset = element<HTMLButtonElement>(root, "[data-bank-reset]");
  const confirm = element(root, "[data-bank-confirm]");
  const summary = element(root, "[data-bank-summary]");
  const labels = JSON.parse(root.dataset.labels!) as Record<string, string>;
  const locale = root.dataset.locale ?? "en";
  const format = new Intl.NumberFormat(locale, { useGrouping: false });
  const setText = (node: HTMLElement, label: string) => {
    node.textContent = labels[label] ?? "";
  };
  const message = (key: string, values: Record<string, number>) =>
    (labels[key] ?? "").replace(/\{([a-z]+)\}/gu, (_, name: string) =>
      format.format(values[name] ?? 0),
    );
  const select = (name: string) =>
    element<HTMLSelectElement>(form, `[name="${name}"]`);
  const pageInput = element<HTMLInputElement>(form, '[name="page"]');
  const pageTotal = element(form, "[data-bank-page-total]");
  const start = element<HTMLButtonElement>(form, 'button[type="submit"]');
  const catalog = await data<BankCatalog>();
  const pLabels = JSON.parse(root.dataset.progressLabels!) as ProgressMessages;
  const pStatus = element(root, "[data-pg-practice-status]");
  const restoreButton = element<HTMLButtonElement>(
    root,
    "[data-pg-practice-resume]",
  );
  const persisted = practiceProgress(pStatus, pLabels, catalog.release);
  const gradingPanel = root.querySelector<HTMLElement>("[data-grading-panel]");
  const grading =
    gradingPanel && catalog.asOf
      ? (await import("./grading-client.ts")).initGrading(gradingPanel, {
          bytes: bankBytes,
          asOf: catalog.asOf,
          locale,
          speed: labels.speed!,
          unavailable: labels.mediaPending!,
          regradeLabel: pLabels.pgUpdates,
          onEvaluationStart: () => {
            persisted.started();
          },
          onEvaluationFailure: () => notice(pStatus, pLabels, "pgFailure"),
          onChange: () => remember(),
          onEvaluation: (session, position, result) => {
            const item = items[position];
            if (!item) return;
            const facets =
              item.kind === "fixed"
                ? item.row.facets
                : resolveRule(item)?.facets;
            const context = practiceContext(
              facets,
              session,
              viewed.get(position),
            );
            const applied = result.applied;
            if (applied) {
              context.curriculum = applied.curriculum ?? context.curriculum;
              context.exam = applied.exam ?? context.exam;
              context.year = applied.year;
              context.country =
                applied.scope.kind === "international"
                  ? undefined
                  : applied.scope.country;
              context.subdivision =
                applied.scope.kind === "subdivision"
                  ? applied.scope.subdivision
                  : undefined;
            }
            return persisted.evaluation(
              session,
              position,
              result,
              context,
              studyState(),
              {
                concepts: facets?.concepts,
                misconceptionTags:
                  item.kind === "fixed" && result.status === "INCORRECT"
                    ? item.row.misconceptions
                    : undefined,
              },
            );
          },
        })
      : undefined;
  const viewed = new Map<number, Prompt>();
  const reviewRules = new Map<string, Rule>();
  const resolveRule = (
    item: { kind: "fixed" } | { kind: "generated"; prompt: Prompt },
  ): Rule | undefined =>
    item.kind === "generated"
      ? (reviewRules.get(keyText(item.prompt.key)) ??
        catalogPage.rules.find(({ key }) => sameKey(key, item.prompt.key)))
      : undefined;
  if (catalog.version !== 1 || !Array.isArray(catalog.disciplines))
    throw new Error("Unknown bank catalog version");
  const url = new URL(location.href);
  let pendingUnit = url.searchParams.get("unit");
  const pendingDiscipline = url.searchParams.get("discipline");
  let catalogPage: IndexPage = { fixed: [], rules: [], labels: {} };
  let activeSession: Session | undefined;
  let items: Awaited<ReturnType<typeof selectQuestions>>["results"] = [];
  let current = 0;
  let generation = 0;
  let request = 0;
  let prompt: Prompt | undefined;
  let sessionPage = 1;
  const choicesHaveBeenSet = new Set<number>();
  const desired = () => select("locale").value || locale;
  const studyState = (): StudyState =>
    grading?.persistedState() ?? { hints: [], revealed: [], policies: [] };
  function activeContext() {
    const item = items[current];
    return activeSession
      ? practiceContext(
          item?.kind === "fixed"
            ? item.row.facets
            : item && resolveRule(item)?.facets,
          activeSession,
          prompt,
        )
      : {};
  }
  function remember(immediate = false) {
    if (activeSession && items[current])
      persisted.draft(
        activeSession,
        activeContext(),
        sessionPage,
        current,
        choicesHaveBeenSet,
        studyState(),
        immediate,
      );
  }
  function fill(name: string, values: Map<string, string>, blank = true) {
    const control = select(name);
    const previousValue = control.value;
    control.replaceChildren();
    if (blank) control.append(new Option(labels.available, ""));
    for (const [id, title] of values) control.append(new Option(title, id));
    if (values.has(previousValue)) control.value = previousValue;
  }
  fill(
    "discipline",
    new Map(catalog.disciplines.map(({ id, title }) => [id, title])),
  );
  if (pendingDiscipline && catalog.indices[pendingDiscipline])
    select("discipline").value = pendingDiscipline;

  function selection(): Selection {
    const values = new FormData(form);
    const value = (name: string) => String(values.get(name) ?? "") || undefined;
    const seedControl = element<HTMLInputElement>(form, 'input[name="seed"]');
    if (!seedControl.value)
      seedControl.value = String(crypto.getRandomValues(new Uint32Array(1))[0]);
    return {
      mode: select("mode").value as Selection["mode"],
      count: Number(value("count")),
      seed: Number(seedControl.value),
      shuffle: values.has("shuffle"),
      discipline: value("discipline"),
      topic: value("topic"),
      course: value("course"),
      unit: value("unit"),
      curriculum: value("curriculum"),
      exam: value("exam"),
      country: value("country"),
      subdivision: value("subdivision"),
      locale: value("locale"),
      level: value("level") === undefined ? undefined : Number(value("level")),
      difficulty: value("difficulty") as Selection["difficulty"],
      type: value("type") as Selection["type"],
    };
  }
  function showAvailability() {
    const scope = selection();
    const fixed = new Set(
      catalogPage.fixed
        .filter((row) => matches(row.facets, scope, row.translations))
        .map((row) => row.key.id),
    );
    const rules = catalogPage.rules.filter((row) =>
      matches(row.facets, scope),
    ).length;
    availability.textContent = message("status", { fixed: fixed.size, rules });
  }
  async function load(resetPage: boolean) {
    const revision = ++request;
    start.disabled = true;
    const group = catalog.indices[select("discipline").value || "all"];
    if (resetPage) {
      const pages = group?.pages ?? 0;
      pageInput.max = String(Math.max(1, pages));
      pageTotal.textContent = "/ " + format.format(pages);
      pageInput.value = "1";
    }
    const requested = pageInput.valueAsNumber;
    const page = Number.isSafeInteger(requested)
      ? Math.max(1, Math.min(Number(pageInput.max), requested))
      : 1;
    pageInput.value = String(page);
    const index = page - 1;
    const loaded = (await bankPage(
      catalog,
      index + 1,
      select("discipline").value || "all",
    )) ?? { fixed: [], rules: [], labels: {} };
    if (revision !== request) return;
    catalogPage = loaded;
    const facets = [...loaded.fixed, ...loaded.rules].map(
      ({ facets }) => facets,
    );
    for (const [name, key] of [
      ["topic", "topics"],
      ["course", "courses"],
      ["unit", "units"],
      ["curriculum", "curricula"],
      ["exam", "exams"],
    ] as const) {
      fill(
        name,
        new Map(
          facets.flatMap((facet) =>
            facet[key].map(({ id }) => [id, loaded.labels[id] ?? id]),
          ),
        ),
      );
    }
    const countries = new Intl.DisplayNames([locale], {
      type: "region",
      fallback: "code",
    });
    const languages = new Intl.DisplayNames([locale], {
      type: "language",
      fallback: "code",
    });
    fill(
      "country",
      new Map(
        facets.flatMap(({ scope }) =>
          scope.kind === "international"
            ? []
            : [[scope.country, countries.of(scope.country) ?? scope.country]],
        ),
      ),
    );
    fill(
      "subdivision",
      new Map(
        facets.flatMap(({ scope }) =>
          scope.kind === "subdivision"
            ? [[scope.subdivision, scope.subdivision]]
            : [],
        ),
      ),
    );
    const tags = new Set([
      ...facets.map((facet) => facet.locale),
      ...loaded.fixed.flatMap((row) => row.translations ?? []),
    ]);
    fill(
      "locale",
      new Map([...tags].map((tag) => [tag, languages.of(tag) ?? tag])),
    );
    if (pendingUnit && /^unit:[a-z0-9][a-z0-9-]{0,95}$/u.test(pendingUnit)) {
      const control = select("unit");
      if (
        !Array.from(control.options).some(({ value }) => value === pendingUnit)
      )
        control.append(new Option(pendingUnit, pendingUnit));
      control.value = pendingUnit;
      pendingUnit = null;
    }
    showAvailability();
    status.textContent = "";
    start.disabled = false;
  }
  function updateSteps() {
    if (!activeSession) return;
    Array.from(steps.querySelectorAll<HTMLButtonElement>("button")).forEach(
      (button, index) => {
        const state = activeSession!.entries[index]!.responseState;
        button.setAttribute(
          "aria-label",
          format.format(index + 1) + " · " + labels[state],
        );
        if (index === current) button.setAttribute("aria-current", "step");
        else button.removeAttribute("aria-current");
      },
    );
  }
  function addField(text: string, control: HTMLElement) {
    const label = create("label", text);
    label.className = "qb-field";
    label.append(control);
    fields.append(label);
  }
  function responseForm() {
    if (!prompt || !activeSession) return;
    const entry = activeSession.entries[current]!;
    fields.replaceChildren();
    const existing = entry.response;
    const metadata = prompt;
    const options = (ids: string[]) =>
      ids.map((id) => metadata.choices!.find((item) => item.id === id)!);
    if (metadata.choices && metadata.type !== "order") {
      for (const choice of options(entry.choiceOrder)) {
        const label = create("label");
        label.className = "ds-flex";
        const control = create("input");
        control.type = metadata.type === "multiple" ? "checkbox" : "radio";
        control.name = "bank-choice";
        control.value = choice.id;
        control.checked =
          existing?.kind === "choice" && existing.ids.includes(choice.id);
        label.append(control, document.createTextNode(choice.text));
        fields.append(label);
      }
    } else if (metadata.fields || metadata.type === "order") {
      const keys =
        metadata.type === "order"
          ? entry.choiceOrder
          : metadata.fields!.map(({ id }) => id);
      const categories =
        metadata.type === "order"
          ? options(entry.choiceOrder)
          : metadata.categories;
      for (const [index, key] of keys.entries()) {
        const control = categories ? create("select") : create("input");
        control.dataset.answerCell = key;
        control.className = "ds-control";
        if (control instanceof HTMLSelectElement) {
          control.append(new Option(labels.choose, ""));
          for (const option of categories!)
            control.append(new Option(option.text, option.id));
        } else control.maxLength = maxAnswerLength;
        control.value =
          existing?.kind === "cells" ? (existing.values[key] ?? "") : "";
        addField(
          metadata.type === "order"
            ? format.format(index + 1)
            : metadata.fields![index]!.text,
          control,
        );
      }
    } else {
      const control = ["numeric", "symbolic"].includes(metadata.type)
        ? create("input")
        : create("textarea");
      control.className = "ds-control";
      control.maxLength = maxAnswerLength;
      if (metadata.type === "numeric") control.inputMode = "text";
      control.value = existing?.kind === "text" ? existing.value : "";
      addField(
        [labels.answer, metadata.unitLabel].filter(Boolean).join(" · "),
        control,
      );
    }
    setText(responseLabel, entry.responseState);
  }
  function capture() {
    if (!activeSession || !prompt || activeSession.state !== "active") return;
    const choices = Array.from(
      fields.querySelectorAll<HTMLInputElement>(
        'input[name="bank-choice"]:checked',
      ),
    );
    const cells = Array.from(
      fields.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
        "[data-answer-cell]",
      ),
    );
    const text = fields.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      "input:not([name]),textarea",
    );
    const response: Response =
      prompt.choices && prompt.type !== "order"
        ? { kind: "choice", ids: choices.map(({ value }) => value) }
        : cells.length
          ? {
              kind: "cells",
              values: Object.fromEntries(
                cells.map((control) => [
                  control.dataset.answerCell!,
                  control.value,
                ]),
              ),
            }
          : { kind: "text", value: text?.value ?? "" };
    setText(
      responseLabel,
      storeResponse(activeSession, current, prompt, response),
    );
    updateSteps();
    remember();
  }
  async function open(position: number) {
    if (!activeSession || !items[position] || activeSession.state !== "active")
      return;
    if (prompt) capture();
    grading?.loading();
    current = position;
    prompt = undefined;
    promptPane.replaceChildren();
    fields.replaceChildren();
    const requestId = ++generation;
    fieldset.disabled = true;
    submit.disabled = true;
    review.disabled = true;
    confirm.hidden = true;
    const item = items[position]!;
    await checkPackedReview();
    const exact = activeSession.entries[position]!;
    const pane = create("div");
    let loaded: Prompt;
    if (item.kind === "fixed") {
      if (!item.row.fragment) throw new Error("Question body missing");
      const decoded = new DOMParser().parseFromString(
        await bankBytes(item.row.fragment),
        "text/html",
      );
      const frame = element(decoded, "[data-bank-fragment]");
      if (frame.dataset.bankFragment !== keyText(exact.key))
        throw new Error("Question revision mismatch");
      const variants = Array.from(
        frame.querySelectorAll<HTMLElement>("[data-bank-variant]"),
      );
      const variant =
        variants.find((entry) => entry.lang === desired()) ?? variants[0];
      if (!variant) throw new Error("Question translation unavailable");
      loaded = {
        ...(JSON.parse(variant.dataset.bankVariant!) as Omit<Prompt, "prompt">),
        prompt: "",
      };
      const requestedTranslation =
        url.searchParams.get("item") === exact.key.id
          ? url.searchParams.get("translation")
          : null;
      if (
        !sameKey(loaded.key, exact.key) ||
        (requestedTranslation &&
          (!loaded.translation ||
            keyText(loaded.translation) !== requestedTranslation)) ||
        (exact.translation &&
          (!loaded.translation ||
            !sameKey(exact.translation, loaded.translation)))
      )
        throw new Error("Question translation revision mismatch");
      for (const sibling of Array.from(frame.children)) {
        if (sibling.hasAttribute("data-bank-variant") && sibling !== variant)
          continue;
        pane.append(document.importNode(sibling, true));
      }
      pane.querySelectorAll("script").forEach((script) => script.remove());
    } else {
      loaded = item.prompt;
      const paragraph = create("p", loaded.prompt);
      paragraph.lang = loaded.locale;
      pane.append(paragraph);
    }
    if (requestId !== generation) return;
    prompt = loaded;
    viewed.set(position, loaded);
    exact.translation = loaded.translation;
    exact.grading = loaded.grading;
    if (!choicesHaveBeenSet.has(position)) {
      const ids = loaded.choices?.map(({ id }) => id) ?? [];
      exact.choiceOrder = activeSession.selection.shuffle
        ? shuffle(ids, (activeSession.selection.seed + position) >>> 0)
        : ids;
      choicesHaveBeenSet.add(position);
    } else {
      const available = (loaded.choices ?? []).map(({ id }) => id).sort();
      if (!sameData(available, [...exact.choiceOrder].sort()))
        throw new Error("Saved choices changed");
      if (exact.response)
        storeResponse(activeSession, position, loaded, exact.response);
    }
    promptPane.replaceChildren(pane);
    setupAudio(pane, { speed: labels.speed, unavailable: labels.mediaPending });
    heading.textContent = loaded.title;
    heading.lang = loaded.locale;
    heading.dir = "auto";
    fields.lang = loaded.targetLocale ?? loaded.locale;
    fields.dir = "auto";
    language.hidden = loaded.locale === desired();
    setText(language, "original");
    progress.textContent = message("progress", {
      current: position + 1,
      total: items.length,
    });
    previous.disabled = position === 0;
    next.disabled = position === items.length - 1;
    responseForm();
    updateSteps();
    grading?.open(activeSession, position, item, loaded, resolveRule(item));
    heading.focus();
    fieldset.disabled = false;
    submit.disabled = false;
    review.disabled = false;
    remember(true);
  }
  function failed() {
    diagnostic("reference", "unavailable");
    setText(status, "unavailable");
  }
  fields.addEventListener("input", capture);
  fields.addEventListener("change", capture);
  previous.addEventListener("click", () => {
    void open(current - 1).catch(failed);
  });
  next.addEventListener("click", () => {
    void open(current + 1).catch(failed);
  });
  review.addEventListener("click", () => {
    if (!prompt || !activeSession) return;
    capture();
    confirm.hidden = false;
    summary.textContent = message("reviewCount", {
      answered: activeSession.entries.filter(
        ({ responseState }) => responseState === "answered",
      ).length,
      total: items.length,
    });
    summary.focus();
  });
  resume.addEventListener("click", () => {
    confirm.hidden = true;
    heading.focus();
  });
  submit.addEventListener("click", () => {
    if (!activeSession || !prompt) return;
    capture();
    activeSession.state = "submitted";
    remember(true);
    persisted.stop();
    confirm.hidden = true;
    fieldset.disabled = true;
    for (const node of [
      review,
      previous,
      next,
      ...steps.querySelectorAll("button"),
    ]) {
      (node as HTMLButtonElement).disabled = true;
    }
    if (grading) {
      status.textContent = "";
      void grading
        .submit(activeSession, items, viewed, resolveRule)
        .catch(failed);
      return;
    }
    setText(status, "submitted");
    status.tabIndex = -1;
    status.focus();
  });
  reset.addEventListener("click", () => {
    if (activeSession?.state === "active") remember(true);
    persisted.stop();
    generation++;
    grading?.reset();
    viewed.clear();
    reviewRules.clear();
    activeSession = undefined;
    prompt = undefined;
    items = [];
    choicesHaveBeenSet.clear();
    sessionPane.hidden = true;
    form.hidden = false;
    status.textContent = "";
    select("discipline").focus();
  });
  form.addEventListener("change", (event) => {
    if (event.target === select("discipline")) void load(true).catch(failed);
    else if (event.target === pageInput) void load(false).catch(failed);
    else showAvailability();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (start.disabled) return;
    start.disabled = true;
    const filters = selection();
    void (async () => {
      const selected = await selectQuestions(
        catalogPage.fixed,
        catalogPage.rules,
        filters,
      );
      items = selected.results;
      if (!items.length) {
        setText(status, "noMatch");
        return;
      }
      activeSession = startSession(
        filters,
        items.map((item) =>
          item.kind === "generated"
            ? item
            : {
                prompt: {
                  key: item.row.key,
                  type: item.row.facets.type,
                  title: item.row.title,
                  locale: item.row.facets.locale,
                  prompt: "",
                },
              },
        ),
      );
      sessionPage = Math.max(1, Number(pageInput.value) || 1);
      showSession(activeSession);
      status.textContent =
        items.length < filters.count
          ? message("shortage", {
              available: items.length,
              requested: filters.count,
            })
          : "";
      await open(0);
    })()
      .catch(failed)
      .finally(() => {
        start.disabled = false;
      });
  });
  function showSession(session: Session, restored?: RecordOf<"draft">) {
    steps.replaceChildren();
    for (const [index] of items.entries()) {
      const button = create("button", format.format(index + 1));
      button.type = "button";
      button.className = "ds-button";
      button.addEventListener("click", () => void open(index).catch(failed));
      steps.append(button);
    }
    form.hidden = true;
    sessionPane.hidden = false;
    restoreButton.hidden = true;
    persisted.tracking(session, activeContext, () => current, restored);
  }
  function replayMatches(
    actual: NonNullable<Session["entries"][number]["replay"]>,
    saved: typeof actual,
  ) {
    return sameData(
      {
        ...actual,
        questionSignature: saved.questionSignature
          ? actual.questionSignature
          : undefined,
      },
      saved,
    );
  }
  async function startReview(id: string) {
    reviewRules.clear();
    const engine = await localProgress();
    const item = await engine.get(id);
    if (
      item?.kind !== "review-item" ||
      item.control !== "active" ||
      (item.reason === "resolved" && !item.manual)
    )
      return failed();
    const source = await engine.get(item.sourceAttempt);
    if (source?.kind !== "attempt") return failed();
    const replay = source.result.replay;
    const lookup = await locateReview(
      catalog,
      replay?.rule.id ?? source.content.id,
    );
    const original = replay ? lookup?.rule : lookup?.fixed;
    if (
      !lookup ||
      !original ||
      !sameKey(original.key, replay?.rule ?? source.content)
    )
      return failed();
    const requestedMode = url.searchParams.get("mode");
    const mode =
      requestedMode === "related" || requestedMode === "variant"
        ? requestedMode
        : "same";
    let selected: typeof items;
    if (mode === "related") {
      const previous = await engine.query({ kind: "attempt", limit: 1000 });
      const settings = await engine.get("review-settings");
      const difficulty = url.searchParams.get("difficulty");
      const proposed = recommend(
        original,
        lookup.contents.fixed,
        source.context,
        new Set(
          previous.records.flatMap((row) =>
            row.kind === "attempt" ? [row.content.id] : [],
          ),
        ),
        difficulty === "introductory" ||
          difficulty === "standard" ||
          difficulty === "advanced"
          ? difficulty
          : undefined,
        settings?.kind === "review-settings" && settings.worldwide,
      );
      const count = Math.max(
        1,
        Math.min(20, Number(url.searchParams.get("count")) || 1),
      );
      selected = proposed
        .slice(0, count)
        .map(({ row }) => ({ kind: "fixed", row }));
      if (!selected.length) return setText(status, "noMatch");
    } else if (replay && lookup.rule) {
      const { generate, prepareRule } =
        await import("../../../../packages/assessment-engine/src/generate.ts");
      const prepared = await prepareRule(lookup.rule);
      const actual = await generate(lookup.rule, replay.seed, prepared);
      if (!replayMatches(actual.replay, replay)) return failed();
      if (mode === "same") selected = [{ kind: "generated", ...actual }];
      else {
        const previous = await engine.query({
          kind: "attempt",
          content: replay.rule.id,
          limit: 2000,
        });
        const known = new Set(
          previous.records.flatMap((row) =>
            row.kind === "attempt" && row.result.replay
              ? [
                  row.result.replay.questionSignature ??
                    row.result.replay.instanceId,
                ]
              : [],
          ),
        );
        known.add(actual.signature);
        selected = [];
        for (const seed of crypto.getRandomValues(new Uint32Array(24))) {
          const candidate = await generate(lookup.rule, seed, prepared);
          if (
            known.has(candidate.signature) ||
            known.has(candidate.replay.instanceId)
          )
            continue;
          selected.push({ kind: "generated", ...candidate });
          break;
        }
        if (!selected.length) return setText(status, "noMatch");
      }
    } else if (mode === "same" && lookup.fixed) {
      selected = [{ kind: "fixed", row: lookup.fixed }];
    } else return setText(status, "noMatch");
    select("discipline").value = "";
    await load(true);
    pageInput.value = String(lookup.page);
    await load(false);
    const {
      course,
      unit,
      curriculum,
      exam,
      country,
      subdivision,
      level,
      explanation,
    } = source.context;
    const filters: Selection = {
      mode: replay && mode !== "related" ? "generated" : "fixed",
      count: selected.length,
      seed: crypto.getRandomValues(new Uint32Array(1))[0]!,
      shuffle: false,
      course: course?.id,
      unit: unit?.id,
      curriculum: curriculum?.id,
      exam: exam?.id,
      country,
      subdivision,
      level,
      locale: explanation,
    };
    if (explanation) select("locale").value = explanation;
    items = selected;
    const session = startSession(
      filters,
      selected.map((entry) =>
        entry.kind === "generated"
          ? entry
          : {
              prompt: {
                key: entry.row.key,
                title: entry.row.title,
                type: entry.row.facets.type,
                locale: entry.row.facets.locale,
                prompt: "",
              },
            },
      ),
    );
    session.review = selected.map(() => ({ item: id, mode }));
    activeSession = session;
    sessionPage = lookup.page;
    if (source.result.policy)
      grading?.restoreState({
        hints: [],
        revealed: [],
        policies: selected.flatMap((entry, i) =>
          entry.kind === "fixed" &&
          entry.row.gradingAssets?.alternatives?.some(({ key }) =>
            sameKey(key, source.result.policy!),
          )
            ? [
                [i, source.result.policy!] as [
                  number,
                  NonNullable<typeof source.result.policy>,
                ],
              ]
            : [],
        ),
      });
    showSession(session);
    await open(0);
  }
  async function startMixedReview(ids: string[]) {
    const engine = await localProgress();
    const { generate } =
      await import("../../../../packages/assessment-engine/src/generate.ts");
    const group: {
      source: RecordOf<"attempt">;
      id: string;
      page: number;
      selected: (typeof items)[number];
    }[] = [];
    const seen = new Set<string>();
    reviewRules.clear();
    for (const id of ids) {
      const item = await engine.get(id);
      if (
        item?.kind !== "review-item" ||
        item.control !== "active" ||
        (item.reason === "resolved" && !item.manual)
      )
        continue;
      const source = await engine.get(item.sourceAttempt);
      if (
        source?.kind !== "attempt" ||
        seen.has(source.content.id) ||
        (group[0] && !sameRegion(source.context, group[0].source.context))
      )
        continue;
      const replay = source.result.replay;
      const lookup = await locateReview(
        catalog,
        replay?.rule.id ?? source.content.id,
      );
      if (!lookup) continue;
      if (replay && lookup.rule && sameKey(lookup.rule.key, replay.rule)) {
        const rendered = await generate(lookup.rule, replay.seed);
        if (!replayMatches(rendered.replay, replay)) continue;
        reviewRules.set(keyText(lookup.rule.key), lookup.rule);
        group.push({
          source,
          id,
          page: lookup.page,
          selected: { kind: "generated", ...rendered },
        });
      } else if (
        !replay &&
        lookup.fixed &&
        sameKey(lookup.fixed.key, source.content)
      )
        group.push({
          source,
          id,
          page: lookup.page,
          selected: { kind: "fixed", row: lookup.fixed },
        });
      else continue;
      seen.add(source.content.id);
    }
    const first = group[0];
    if (!first) return setText(status, "noMatch");
    const { country, subdivision, curriculum, exam, explanation } =
      first.source.context;
    const filters: Selection = {
      mode: "mixed",
      count: group.length,
      seed: 0,
      shuffle: false,
      country,
      subdivision,
      curriculum: curriculum?.id,
      exam: exam?.id,
      locale: explanation,
    };
    await load(true);
    sessionPage = first.page;
    pageInput.value = String(sessionPage);
    await load(false);
    if (explanation) select("locale").value = explanation;
    items = group.map(({ selected }) => selected);
    const session = startSession(
      filters,
      items.map((entry) =>
        entry.kind === "generated"
          ? entry
          : {
              prompt: {
                key: entry.row.key,
                type: entry.row.facets.type,
                title: entry.row.title,
                locale: entry.row.facets.locale,
                prompt: "",
              },
            },
      ),
    );
    session.review = group.map(({ id }) => ({ item: id, mode: "same" }));
    activeSession = session;
    grading?.restoreState({
      hints: [],
      revealed: [],
      policies: group.flatMap(({ selected, source }, index) => {
        const key = source.result.policy;
        return key &&
          selected.kind === "fixed" &&
          selected.row.gradingAssets?.alternatives?.some((policy) =>
            sameKey(policy.key, key),
          )
          ? [[index, key] as [number, NonNullable<typeof key>]]
          : [];
      }),
    });
    showSession(session);
    await open(0);
    if (group.length < ids.length)
      status.textContent = message("shortage", {
        available: group.length,
        requested: ids.length,
      });
  }
  async function restoreDraft(id?: string) {
    const saved = await persisted.find(id);
    if (!saved) {
      notice(pStatus, pLabels, "pgDraftChanged");
      return;
    }
    const snapshot = saved.session;
    if (
      snapshot.selection.discipline &&
      !catalog.indices[snapshot.selection.discipline]
    )
      throw new Error("Archived group");
    select("discipline").value = snapshot.selection.discipline ?? "";
    await load(true);
    if (
      !Number.isSafeInteger(saved.page) ||
      saved.page < 1 ||
      saved.page > Number(pageInput.max)
    )
      throw new Error("Archived question bank page");
    pageInput.value = String(saved.page);
    await load(false);
    const { generate } =
      await import("../../../../packages/assessment-engine/src/generate.ts");
    reviewRules.clear();
    const restored = await Promise.all(
      snapshot.entries.map(async (entry) => {
        if (!entry.replay) {
          const row =
            catalogPage.fixed.find((item) => sameKey(item.key, entry.key)) ??
            (snapshot.review
              ? (await locateReview(catalog, entry.key.id))?.fixed
              : undefined);
          if (!row || !sameKey(row.key, entry.key))
            throw new Error("Archived fixed question");
          return { kind: "fixed" as const, row };
        }
        const rule =
          catalogPage.rules.find(({ key }) =>
            sameKey(key, entry.replay!.rule),
          ) ??
          (snapshot.review
            ? (await locateReview(catalog, entry.replay!.rule.id))?.rule
            : undefined);
        if (!rule || !sameKey(rule.key, entry.replay.rule))
          throw new Error("Archived generator");
        if (snapshot.review) reviewRules.set(keyText(rule.key), rule);
        const instance = await generate(rule, entry.replay.seed);
        if (
          !replayMatches(instance.replay, entry.replay) ||
          !sameKey(instance.prompt.key, entry.key)
        )
          throw new Error("Changed generator");
        return {
          kind: "generated" as const,
          prompt: instance.prompt,
          replay: instance.replay,
        };
      }),
    );
    grading?.reset();
    viewed.clear();
    grading?.restoreState({
      hints: saved.hints,
      revealed: saved.revealed ?? [],
      policies: saved.policies ?? [],
    });
    choicesHaveBeenSet.clear();
    for (const entry of saved.visited) choicesHaveBeenSet.add(entry);
    items = restored;
    sessionPage = saved.page;
    activeSession = snapshot;
    current = saved.index;
    prompt = undefined;
    select("locale").value = snapshot.selection.locale ?? "";
    showSession(snapshot, saved);
    await open(saved.index);
  }
  await load(true);
  form.hidden = false;
  const picked = url.searchParams.get("item");
  const pickedRule = url.searchParams.get("rule");
  const pickedRevision = Number(url.searchParams.get("revision"));
  const requested = url.searchParams.get("resume");
  const reviewing = url.searchParams.get("review");
  const queue = (url.searchParams.get("reviewQueue") ?? "")
    .split(",")
    .slice(0, 20)
    .filter((value) => /^rv:a:[0-9a-f-]{36}:[0-9]{1,2}$/u.test(value));
  if (
    picked &&
    /^question:[a-z0-9][a-z0-9-]{0,95}$/u.test(picked) &&
    Number.isSafeInteger(pickedRevision) &&
    pickedRevision > 0
  ) {
    const exact = await locateReview(catalog, picked);
    const row = exact?.fixed;
    if (!row || row.key.revision !== pickedRevision) {
      setText(status, "unavailable");
    } else {
      const requestedLanguage = url.searchParams.get("language") ?? "";
      const chosen = [row.facets.locale, ...(row.translations ?? [])].includes(
        requestedLanguage,
      )
        ? requestedLanguage
        : row.facets.locale;
      select("discipline").value = "";
      if (exact) {
        pageInput.value = String(exact.page);
        sessionPage = exact.page;
        catalogPage = exact.contents;
      }
      const languageSelect = select("locale");
      if (
        !Array.from(languageSelect.options).some(
          ({ value }) => value === chosen,
        )
      )
        languageSelect.add(new Option(chosen, chosen));
      languageSelect.value = chosen;
      const choice: Selection = {
        ...selection(),
        locale: chosen,
        mode: "fixed",
        count: 1,
        shuffle: false,
      };
      items = [{ kind: "fixed", row }];
      activeSession = startSession(choice, [
        {
          prompt: {
            key: row.key,
            type: row.facets.type,
            title: row.title,
            locale: chosen,
            prompt: "",
          },
        },
      ]);
      showSession(activeSession);
      await open(0);
    }
  } else if (
    pickedRule &&
    /^question-generator:[a-z0-9][a-z0-9-]{0,95}$/u.test(pickedRule) &&
    Number.isSafeInteger(pickedRevision) &&
    pickedRevision > 0
  ) {
    const exact = await locateReview(catalog, pickedRule);
    const rule = exact?.rule;
    if (!exact || !rule || rule.key.revision !== pickedRevision) {
      setText(status, "unavailable");
    } else {
      select("discipline").value = "";
      pageInput.value = String(exact.page);
      sessionPage = exact.page;
      catalogPage = exact.contents;
      const choice: Selection = {
        ...selection(),
        mode: "generated",
        count: 1,
        shuffle: false,
      };
      items = (await selectQuestions([], [rule], choice)).results;
      const selected = items[0];
      if (selected?.kind === "generated") {
        activeSession = startSession(choice, [selected]);
        showSession(activeSession);
        await open(0);
      } else setText(status, "unavailable");
    }
  } else if (requested && /^[0-9a-f-]{36}$/iu.test(requested)) {
    void restoreDraft(requested).catch(() =>
      notice(pStatus, pLabels, "pgDraftChanged"),
    );
  } else if (reviewing && /^rv:a:[0-9a-f-]{36}:[0-9]{1,2}$/u.test(reviewing)) {
    await startReview(reviewing).catch(failed);
  } else if (queue.length) {
    await startMixedReview([...new Set(queue)]).catch(failed);
  } else {
    void persisted
      .find()
      .then((draft) => {
        restoreButton.hidden = !draft;
      })
      .catch(() => notice(pStatus, pLabels, "pgFailure"));
  }
  restoreButton.addEventListener(
    "click",
    () =>
      void restoreDraft().catch(() =>
        notice(pStatus, pLabels, "pgDraftChanged"),
      ),
  );
}

for (const root of document.querySelectorAll<HTMLElement>(
  "[data-question-practice]",
)) {
  void init(root).catch(() => {
    const labels = JSON.parse(root.dataset.labels!);
    element(root, "[data-bank-status]").textContent = labels.unavailable;
  });
}
