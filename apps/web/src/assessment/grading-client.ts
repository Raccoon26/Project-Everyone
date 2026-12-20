import type { ContentKey } from "../../../../packages/content-schema/src/model.ts";
import type {
  Locator,
  Prompt,
  QuestionRow,
  Response,
  Rule,
  Session,
} from "../../../../packages/assessment-engine/src/contracts.ts";
import { diagnostic } from "../beta/diagnostics.ts";
import { checkPackedReview } from "./packed-client.ts";
import {
  gradingEvaluator as evaluator,
  keyText,
  sameKey,
} from "../../../../packages/assessment-engine/src/contracts.ts";
import type {
  GradingBundle,
  GradingContext,
  GradingResult,
} from "../../../../packages/assessment-engine/src/grading/evaluate.ts";
import { summarize } from "../../../../packages/assessment-engine/src/grading/summary.ts";
import { setupAudio } from "../learning/audio-client.ts";
import type { StudyState } from "../progress/practice.ts";

type Item =
  { kind: "fixed"; row: QuestionRow } | { kind: "generated"; prompt: Prompt };
type Options = {
  bytes: (locator: Locator) => Promise<string>;
  asOf: string;
  locale: string;
  speed: string;
  unavailable: string;
  regradeLabel?: string;
  onChange?: () => void;
  onEvaluationStart?: () => void;
  onEvaluationFailure?: () => void;
  onEvaluation?: (
    session: Session,
    position: number,
    result: TrackedResult,
  ) => Promise<boolean> | undefined;
};
type TrackedResult = GradingResult & { applied?: GradingContext };
type Hint = {
  locale: string;
  clue: string;
  variants?: { locale: string; clue: string }[];
};
const hintLanguage = (hint: Hint, locale: string) =>
  hint.variants?.find((item) => item.locale === locale) ?? hint;

export function initGrading(root: HTMLElement, options: Options) {
  const at = <T extends HTMLElement = HTMLElement>(name: string) =>
    root.querySelector<T>("[data-gr-" + name + "]")!;
  const messages = JSON.parse(root.dataset.messages!) as Record<string, string>;
  const text = (key: string) => messages[key] ?? key;
  const controls = at("controls");
  const showHint = at<HTMLButtonElement>("hint");
  const check = at<HTMLButtonElement>("check");
  const study = at<HTMLButtonElement>("study");
  const policy = at<HTMLSelectElement>("policy");
  const hints = at("hints");
  const status = at("status");
  const overview = at("overview");
  const summary = at("summary");
  const detail = at("detail");
  const number = new Intl.NumberFormat(options.locale, {
    maximumFractionDigits: 4,
  });
  const selected = new Map<number, ContentKey>();
  const assisted = new Set<number>();
  const locks = new Set<number>();
  const hintsShown = new Map<number, { locale: string; clue: string }[]>();
  const hintCounts = new Map<number, number>();
  const revealed = new Set<number>();
  const files = new Map<string, Promise<string>>();
  let sequence = 0;
  let current:
    | {
        session: Session;
        position: number;
        item: Item;
        prompt: Prompt;
        rule?: Rule;
      }
    | undefined;
  let hintsCount = 0;

  function create<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    value?: string,
  ) {
    const node = document.createElement(tag);
    if (value) node.textContent = value;
    return node;
  }
  function button(label: string, click: () => void) {
    const element = create("button", label);
    element.type = "button";
    element.className = "ds-button";
    element.addEventListener("click", click);
    return element;
  }
  async function file(locator: Locator) {
    await checkPackedReview();
    const key = locator.path + "@" + locator.sha256;
    if (!files.has(key)) {
      files.set(
        key,
        options.bytes(locator).catch((error: unknown) => {
          files.delete(key);
          throw error;
        }),
      );
    }
    return files.get(key)!;
  }
  function payload(item: Item) {
    return item.kind === "fixed" ? item.row.gradingAssets : undefined;
  }
  function renderHints() {
    hints.replaceChildren();
    if (!current) return;
    for (const hint of hintsShown.get(current.position) ?? []) {
      const node = create("li", hint.clue);
      node.lang = hint.locale;
      node.dir = "auto";
      hints.append(node);
    }
    hints.hidden = !hints.children.length;
    showHint.hidden =
      !payload(current.item)?.hints ||
      (hintsCount > 0 && hintsCount === hints.children.length);
  }
  function open(
    session: Session,
    position: number,
    item: Item,
    prompt: Prompt,
    rule?: Rule,
  ) {
    sequence++;
    busy(false);
    current = { session, position, item, prompt, rule };
    hintsCount = 0;
    status.textContent = "";
    detail.hidden = true;
    overview.hidden = true;
    controls.hidden = false;
    const asset = payload(item);
    policy.replaceChildren(new Option(text("standard"), ""));
    for (const option of asset?.alternatives ?? [])
      policy.append(new Option(option.label, keyText(option.key)));
    const saved = selected.get(position);
    if (saved) policy.value = keyText(saved);
    policy.disabled = locks.has(position);
    at("policy-label").hidden = !asset?.alternatives?.length;
    check.hidden = study.hidden =
      Boolean(policy.value) || (item.kind === "fixed" && !asset?.study);
    renderHints();
    const initial = hintCounts.get(position) ?? 0;
    if (initial && asset?.hints) {
      const ticket = sequence;
      void file(asset.hints)
        .then((result) => {
          if (ticket !== sequence) return;
          const contents = (JSON.parse(result) as Hint[]).map((hint) =>
            hintLanguage(hint, prompt.locale),
          );
          hintsCount = contents.length;
          hintsShown.set(position, contents.slice(0, initial));
          renderHints();
        })
        .catch(() => {
          if (ticket === sequence) status.textContent = text("unavailable");
        });
    }
  }
  const busy = (value: boolean) => {
    showHint.disabled = value;
    check.disabled = value;
    study.disabled = value;
  };
  policy.addEventListener("change", () => {
    if (!current) return;
    const next = payload(current.item)?.alternatives?.find(
      ({ key }) => keyText(key) === policy.value,
    )?.key;
    if (next) selected.set(current.position, next);
    else selected.delete(current.position);
    check.hidden = study.hidden =
      Boolean(next) ||
      (current.item.kind === "fixed" && !payload(current.item)?.study);
    options.onChange?.();
  });
  showHint.addEventListener("click", () => {
    const state = current;
    const locator = state && payload(state.item)?.hints;
    if (!state || !locator || state.session.state !== "active") return;
    const ticket = sequence;
    busy(true);
    void (async () => {
      const content = (JSON.parse(await file(locator)) as Hint[]).map((hint) =>
        hintLanguage(hint, state.prompt.locale),
      );
      if (ticket !== sequence || state.session.state !== "active") return;
      hintsCount = content.length;
      const count = hintsShown.get(state.position)?.length ?? 0;
      if (content[count]) {
        hintsShown.set(state.position, content.slice(0, count + 1));
        hintCounts.set(state.position, count + 1);
        assisted.add(state.position);
        options.onChange?.();
        renderHints();
        const announcement = create("span", content[count].clue);
        announcement.lang = content[count].locale;
        announcement.dir = "auto";
        status.replaceChildren(announcement);
        if (showHint.hidden) {
          hints.tabIndex = -1;
          hints.focus();
        }
      }
    })()
      .catch(() => {
        if (ticket === sequence) status.textContent = text("unavailable");
      })
      .finally(() => {
        if (ticket === sequence) busy(false);
      });
  });

  async function grade(
    session: Session,
    position: number,
    item: Item,
    mode: "study" | "submitted",
    displayed?: Prompt,
    rule?: Rule,
  ): Promise<TrackedResult> {
    const entry = session.entries[position]!;
    const fallback: GradingResult = {
      question: entry.key,
      evaluator,
      assisted: assisted.has(position),
      status: "UNAVAILABLE",
      reason: "asset-unavailable",
    };
    try {
      await checkPackedReview();
      const { evaluate } =
        await import("../../../../packages/assessment-engine/src/grading/evaluate.ts");
      if (item.kind === "generated") {
        if (!rule) return fallback;
        return await evaluate({
          kind: "generated",
          session,
          position,
          mode,
          rule,
          assisted: assisted.has(position),
        });
      }
      const assets = payload(item);
      if (!assets) return fallback;
      const bundle = JSON.parse(await file(assets.bundle)) as GradingBundle;
      const key = selected.get(position);
      const approved = key
        ? bundle.policies.find((candidate) => sameKey(candidate.key, key))
        : bundle.policies[0];
      if (!approved) return fallback;
      const prompt = { ...bundle.prompt, prompt: "" };
      if (
        displayed &&
        displayed.locale !== prompt.locale &&
        ["text", "blank"].includes(prompt.type)
      ) {
        return {
          ...fallback,
          status: "DEFERRED",
          reason: "outside-supported-form",
        };
      }
      if (prompt.choices && !entry.choiceOrder.length && !entry.response)
        entry.choiceOrder = prompt.choices.map(({ id }) => id);
      const context = { ...approved.context, asOf: options.asOf };
      const scored = await evaluate({
        kind: "fixed",
        session,
        position,
        mode,
        prompt,
        bundle,
        context,
        assisted: assisted.has(position),
      });
      return { ...scored, applied: context };
    } catch {
      diagnostic("grading", "unavailable");
      return fallback;
    }
  }
  function described(response: Response | undefined, prompt?: Prompt) {
    if (!response) return text("UNANSWERED");
    const option = (value: string) =>
      [...(prompt?.choices ?? []), ...(prompt?.categories ?? [])].find(
        ({ id }) => id === value,
      )?.text ?? value;
    if (response.kind === "text") return response.value;
    if (response.kind === "choice") return response.ids.map(option).join(", ");
    return Object.entries(response.values)
      .filter(([, value]) => value.trim())
      .map(([id, value]) =>
        prompt?.type === "order"
          ? option(value)
          : (prompt?.fields?.find((entry) => entry.id === id)?.text ?? id) +
            " · " +
            option(value),
      )
      .join(" / ");
  }
  function reason(code: string) {
    switch (code) {
      case "missing-unit":
      case "incompatible-unit":
        return text("unit");
      case "rounding-places":
      case "significant-figures":
        return text("precision");
      case "fraction-form":
        return text("fraction");
      case "duplicate-structured":
        return text("duplicate");
      case "numeric-mismatch":
        return text("number");
      default:
        return "";
    }
  }
  function baseDetail(
    result: GradingResult,
    session: Session,
    position: number,
    prompt?: Prompt,
    includeResult = true,
  ) {
    detail.replaceChildren();
    detail.hidden = false;
    const heading = create(
      "h3",
      includeResult ? text(result.status) : text("model"),
    );
    heading.tabIndex = -1;
    detail.append(heading);
    if (includeResult && result.score)
      detail.append(
        create(
          "p",
          number.format(result.score.earned) +
            " / " +
            number.format(result.score.maximum),
        ),
      );
    if (result.assisted) detail.append(create("p", text("assisted")));
    if (includeResult) {
      detail.append(
        create("h4", text("yours")),
        create("p", described(session.entries[position]?.response, prompt)),
      );
      const guidance = reason(result.reason);
      if (guidance) detail.append(create("p", guidance));
      const list = create("ul");
      for (const entry of result.details ?? []) {
        const label =
          [...(prompt?.choices ?? []), ...(prompt?.fields ?? [])].find(
            ({ id }) => id === entry.id,
          )?.text ?? entry.id;
        const points =
          result.reason === "structured"
            ? " (" + number.format(entry.points) + ")"
            : "";
        list.append(create("li", label + " · " + text(entry.state) + points));
      }
      if (list.children.length) detail.append(list);
    }
    if (result.policy) {
      const revisions = create(
        "p",
        [keyText(result.question), keyText(result.policy)].join(" · "),
      );
      revisions.className = "ds-meta";
      detail.append(revisions);
    }
    const renderedQuestion = root
      .closest("[data-bank-session]")
      ?.querySelector<HTMLElement>("[data-bank-heading]");
    if (renderedQuestion && current?.position === position)
      detail.append(button(text("related"), () => renderedQuestion.focus()));
    heading.focus();
  }
  async function reveal(
    result: GradingResult,
    item: Item,
    destination: HTMLElement,
    ticket: number,
    locale: string,
  ) {
    if (result.generatedFeedback) {
      destination.lang = "en";
      destination.append(
        create("h4", text("model")),
        create("p", result.generatedFeedback.answer),
        create("h4", text("explanation")),
        create("p", result.generatedFeedback.reasoning),
      );
      return;
    }
    const assets = payload(item);
    const translated = assets?.feedbackVariants?.[locale];
    const target = translated?.file ?? assets?.feedback;
    if (!target || !result.answer) return;
    const documentFragment = new DOMParser().parseFromString(
      await file(target),
      "text/html",
    );
    if (ticket !== sequence || !destination.isConnected) return;
    const frame =
      documentFragment.querySelector<HTMLElement>("[data-gr-feedback]");
    if (
      !frame ||
      frame.dataset.grFeedback !== keyText(result.question) ||
      frame.dataset.grAnswer !== keyText(result.answer) ||
      (translated &&
        (frame.lang !== locale ||
          frame.dataset.grTranslation !== keyText(translated.translation))) ||
      (result.rubric && frame.dataset.grRubric !== keyText(result.rubric))
    )
      throw new Error("Feedback revision mismatch");
    const imported = document.importNode(frame, true);
    imported.querySelectorAll("script").forEach((node) => node.remove());
    if (result.status !== "INCORRECT" && result.status !== "PARTIALLY_CORRECT")
      imported
        .querySelectorAll("[data-gr-misconception]")
        .forEach((node) => node.remove());
    else
      imported
        .querySelectorAll<HTMLElement>("[data-gr-misconception]")
        .forEach((node) => {
          if (node.dataset.grMisconception !== result.reason) node.remove();
        });
    for (const [slot, label] of [
      ["answer", "model"],
      ["idea", "explanation"],
      ["alternatives", "alternatives"],
      ["rubric", "rubric"],
    ]) {
      const content = imported.querySelector(
        '[data-gr-content="' + slot + '"]',
      );
      if (content) content.before(create("h4", text(label!)));
    }
    if (frame.lang !== locale)
      destination.append(create("p", text("original")));
    destination.append(imported);
    setupAudio(imported, {
      speed: options.speed,
      unavailable: options.unavailable,
    });
  }
  function feedbackControl(
    result: GradingResult,
    item: Item,
    immediate: boolean,
    onReveal?: () => void,
    locale = current?.prompt.locale ?? options.locale,
  ) {
    if (!result.answer && !result.generatedFeedback) return;
    const destination = create("div");
    const trigger = button(text("show"), () => {
      void load();
    });
    trigger.setAttribute("aria-expanded", "false");
    async function load() {
      const ticket = sequence;
      trigger.disabled = true;
      status.textContent = text("loading");
      try {
        await reveal(result, item, destination, ticket, locale);
        if (ticket !== sequence) return;
        status.textContent = "";
        trigger.setAttribute("aria-expanded", "true");
        trigger.hidden = true;
        onReveal?.();
        if (!immediate) {
          destination.tabIndex = -1;
          destination.focus();
        }
      } catch {
        if (ticket !== sequence) return;
        diagnostic("grading", "unavailable");
        status.textContent = text("unavailable");
        trigger.textContent = text("retry");
        trigger.disabled = false;
      }
    }
    detail.append(trigger, destination);
    if (immediate) void load();
  }
  function evaluationClick(showOnly: boolean) {
    const state = current;
    if (!state || state.session.state !== "active") return;
    if (
      !showOnly &&
      state.session.entries[state.position]?.responseState === "unanswered"
    ) {
      status.textContent = text("UNANSWERED");
      return;
    }
    const ticket = ++sequence;
    if (!showOnly) options.onEvaluationStart?.();
    busy(true);
    status.textContent = text("loading");
    const submitted = structuredClone(state.session);
    void grade(
      submitted,
      state.position,
      state.item,
      "study",
      state.prompt,
      state.rule,
    )
      .then((result) => {
        if (ticket !== sequence || state.session.state !== "active") return;
        if (result.answer || result.generatedFeedback) {
          assisted.add(state.position);
          locks.add(state.position);
          policy.disabled = true;
        }
        status.textContent = "";
        baseDetail(
          result,
          submitted,
          state.position,
          state.prompt,
          !showOnly || result.status === "UNAVAILABLE",
        );
        if (!showOnly)
          void options.onEvaluation?.(submitted, state.position, result);
        feedbackControl(result, state.item, true, () => {
          revealed.add(state.position);
          options.onChange?.();
          if (!showOnly)
            void options.onEvaluation?.(submitted, state.position, result);
        });
      })
      .finally(() => {
        if (ticket === sequence) busy(false);
      });
  }
  check.addEventListener("click", () => evaluationClick(false));
  study.addEventListener("click", () => evaluationClick(true));

  async function submit(
    session: Session,
    items: Item[],
    prompts: Map<number, Prompt>,
    resolveRule: (item: Item) => Rule | undefined,
  ) {
    const ticket = ++sequence;
    controls.hidden = true;
    hints.hidden = true;
    detail.hidden = true;
    status.textContent = text("loading");
    const results: TrackedResult[] = [];
    const saves: (Promise<boolean> | undefined)[] = [];
    for (const [position, item] of items.entries()) {
      options.onEvaluationStart?.();
      const result = await grade(
        session,
        position,
        item,
        "submitted",
        prompts.get(position),
        resolveRule(item),
      );
      if (ticket !== sequence) return;
      results.push(result);
      saves.push(options.onEvaluation?.(session, position, result));
    }
    const saved = await Promise.all(saves);
    if (ticket !== sequence) return;
    if (saved.includes(false) && saved.at(-1) !== false)
      options.onEvaluationFailure?.();
    const totals = summarize(results);
    summary.replaceChildren();
    overview.hidden = false;
    const heading = at("results");
    heading.focus();
    status.textContent = "";
    const list = create("ul");
    const count = (label: string, value: number) =>
      list.append(create("li", text(label) + " · " + number.format(value)));
    count("items", results.length);
    count(
      "responses",
      session.entries.filter(
        ({ responseState }) => responseState !== "unanswered",
      ).length,
    );
    count(
      "scored",
      results.filter((result) => result.score !== undefined).length,
    );
    for (const [label, value] of Object.entries(totals.counts))
      count(label, value);
    summary.append(list);
    if (totals.maximum)
      summary.append(
        create(
          "p",
          text(totals.complete ? "points" : "provisional") +
            " · " +
            number.format(totals.earned) +
            " / " +
            number.format(totals.maximum),
        ),
      );
    const rows = create("ol");
    const show = (position: number) => {
      sequence++;
      overview.hidden = true;
      status.textContent = "";
      const result = results[position]!;
      const item = items[position]!;
      baseDetail(result, session, position, prompts.get(position));
      detail.prepend(
        button(text("back"), () => {
          sequence++;
          detail.hidden = true;
          overview.hidden = false;
          status.textContent = "";
          heading.focus();
        }),
      );
      if (position + 1 < results.length)
        detail.prepend(button(text("next"), () => show(position + 1)));
      if (
        options.regradeLabel &&
        payload(item)?.alternatives?.length &&
        !assisted.has(position)
      ) {
        const selection = create("select");
        selection.className = "ds-control";
        selection.setAttribute("aria-label", options.regradeLabel);
        selection.append(new Option(text("standard"), ""));
        for (const option of payload(item)?.alternatives ?? [])
          selection.append(new Option(option.label, keyText(option.key)));
        const active = selected.get(position);
        if (active) selection.value = keyText(active);
        const control = button(options.regradeLabel, () => {
          options.onEvaluationStart?.();
          const next = payload(item)?.alternatives?.find(
            ({ key }) => keyText(key) === selection.value,
          )?.key;
          if (next) selected.set(position, next);
          else selected.delete(position);
          control.disabled = true;
          const operation = sequence;
          void grade(
            session,
            position,
            item,
            "submitted",
            prompts.get(position),
            resolveRule(item),
          ).then(async (scored) => {
            if (operation !== sequence) return;
            results[position] = scored;
            await options.onEvaluation?.(session, position, scored);
            if (operation === sequence) show(position);
          });
        });
        const controls = create("div");
        controls.className = "ds-flex";
        controls.append(selection, control);
        detail.append(controls);
      }
      feedbackControl(
        result,
        item,
        false,
        () => {
          if (revealed.has(position)) return;
          revealed.add(position);
          void options.onEvaluation?.(session, position, result);
        },
        prompts.get(position)?.locale ??
          session.selection.locale ??
          options.locale,
      );
    };
    for (const [position, result] of results.entries()) {
      const item = items[position]!;
      const row = create("li");
      row.append(
        button(
          (item.kind === "fixed" ? item.row.title : item.prompt.title) +
            " · " +
            text(result.status),
          () => show(position),
        ),
      );
      rows.append(row);
    }
    summary.append(rows);
  }

  function loading() {
    sequence++;
    current = undefined;
    detail.hidden = controls.hidden = hints.hidden = true;
    status.textContent = "";
  }
  function reset() {
    loading();
    selected.clear();
    assisted.clear();
    locks.clear();
    hintsShown.clear();
    hintCounts.clear();
    revealed.clear();
    files.clear();
    detail.replaceChildren();
    summary.replaceChildren();
    hints.replaceChildren();
    detail.hidden = overview.hidden = true;
    status.textContent = "";
    busy(false);
  }
  function persistedState(): StudyState {
    return {
      hints: [...hintCounts],
      revealed: [...revealed],
      policies: [...selected],
    };
  }
  function restoreState(state: StudyState) {
    for (const [index, count] of state.hints) {
      hintCounts.set(index, count);
      if (count > 0) assisted.add(index);
    }
    for (const index of state.revealed) {
      revealed.add(index);
      assisted.add(index);
      locks.add(index);
    }
    for (const [index, key] of state.policies) selected.set(index, key);
  }
  return { open, submit, reset, loading, persistedState, restoreState };
}
