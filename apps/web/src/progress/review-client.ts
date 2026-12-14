import { bankData, locateReview } from "../assessment/bank-client.ts";
import type { BankCatalog } from "../../../../packages/assessment-engine/src/contracts.ts";
import { sameKey } from "../../../../packages/assessment-engine/src/contracts.ts";
import { shuffle } from "../../../../packages/assessment-engine/src/random.ts";
import {
  contentId,
  localeCode,
} from "../../../../packages/content-schema/src/model.ts";
import {
  clockZone,
  contextSchema,
  localDay,
  reviewReasons,
  stamp,
  type Context,
  type RecordOf,
  type ReviewItem,
  type Row,
} from "../../../../packages/progress-engine/src/model.ts";
import {
  isReviewItem,
  reviewRef,
} from "../../../../packages/progress-engine/src/review.ts";
import {
  scopes,
  type OrderKey,
  type Search,
} from "../../../../packages/progress-engine/src/store.ts";
import { evidence } from "../../../../packages/review-engine/src/recommend.ts";
import {
  ratings,
  type Rating,
} from "../../../../packages/review-engine/src/scheduler.ts";
import {
  difficulty,
  questionTypes,
} from "../../../../packages/content-schema/src/questions.ts";
import {
  currentContext,
  localProgress,
  notice,
  save,
  studyChanged,
  temporaryBackup,
} from "./local.ts";
import type { ProgressMessages } from "./labels.ts";
import type { ReviewKey } from "./review-labels.ts";

type Card = RecordOf<"review-card">;
type Deck = RecordOf<"review-deck">;
type Item = RecordOf<"review-item">;
type Attempt = RecordOf<"attempt">;
type Settings = RecordOf<"review-settings">;
const reasons = [
  "rvWrong",
  "rvPartial",
  "rvAssisted",
  "rvRevealed",
  "rvMisconception",
  "rvPinned",
  "rvResolved",
] as const;
const ratingNames = ["rvAgain", "rvHard", "rvGood", "rvEasy"] as const;
const dayMs = 86_400_000;
const fieldNames = [
  "discipline",
  "course",
  "unit",
  "country",
  "curriculum",
  "exam",
  "concept",
  "level",
  "difficulty",
  "type",
] as const;
const defaults = (): Settings => ({
  ...stamp(),
  kind: "review-settings",
  id: "review-settings",
  problems: 10,
  newCards: 10,
  minutes: 15,
  include: [...reviewReasons.slice(0, -1)],
  worldwide: false,
  random: false,
});
const dayEnd = (day: string, zone: string) => {
  const middle = Date.parse(day + "T12:00:00Z");
  let lower = middle - 2 * dayMs,
    upper = middle + 2 * dayMs;
  while (upper - lower > 1) {
    const point = Math.floor((upper + lower) / 2);
    if (localDay(point, zone) <= day) lower = point;
    else upper = point;
  }
  return lower;
};
function node<K extends keyof HTMLElementTagNameMap>(tag: K, value?: string) {
  const result = document.createElement(tag);
  if (value !== undefined) {
    result.textContent = value;
    result.dir = "auto";
  }
  return result;
}
const formValue = (form: HTMLFormElement | undefined, name: string) =>
  String(form ? (new FormData(form).get(name) ?? "") : "").trim();
const button = (caption: string, action: () => unknown) => {
  const control = node("button", caption);
  control.type = "button";
  control.className = "ds-button";
  control.addEventListener("click", () => void action());
  return control;
};
const group = (...content: (Node | string)[]) => {
  const result = node("div");
  result.className = "rv-actions";
  result.append(...content);
  return result;
};
const itemGuard = (row: Row): row is Item => row.kind === "review-item";
const attemptGuard = (row: Row): row is Attempt => row.kind === "attempt";
const cardGuard = (row: Row): row is Card => row.kind === "review-card";
const deckGuard = (row: Row): row is Deck => row.kind === "review-deck";
const toKey = (value: string, revision = 1) => {
  if (!value) return undefined;
  const match = /^(.*)@(\d+)$/u.exec(value);
  return {
    id: contentId.parse(match ? match[1] : value),
    revision: match ? Number(match[2]) : revision,
  };
};
const showKey = (key?: { id: string; revision: number }) =>
  key ? key.id + "@" + key.revision : "";
function readContext(form: HTMLFormElement, previous?: Context) {
  const raw = (name: string) =>
    form.elements.namedItem(name) ? formValue(form, name) : undefined;
  return contextSchema.parse(
    currentContext({
      ...previous,
      discipline: raw("discipline") || previous?.discipline,
      country: raw("country")?.toUpperCase() || previous?.country,
      course: toKey(raw("course") ?? "") ?? previous?.course,
      unit: toKey(raw("unit") ?? "") ?? previous?.unit,
      curriculum: toKey(raw("curriculum") ?? "") ?? previous?.curriculum,
      exam: toKey(raw("exam") ?? "") ?? previous?.exam,
    }),
  );
}
function fillControl(
  form: HTMLFormElement,
  name: string,
  value: string | number | undefined,
) {
  const field = form.elements.namedItem(name);
  if (
    field instanceof HTMLInputElement ||
    field instanceof HTMLSelectElement ||
    field instanceof HTMLTextAreaElement
  )
    field.value = String(value ?? "");
}

async function face(
  content: string,
  lang: string | undefined,
  form: Card["form"],
  reveal: boolean,
) {
  const text = node("p");
  text.className = "rv-face";
  text.dir = "auto";
  if (lang) text.lang = lang;
  const value =
    form === "cloze" && !reveal
      ? content.replace(/\[\[([^[\]]{1,160})\]\]/gu, " ⟦…⟧ ")
      : content.replace(/\[\[([^[\]]{1,160})\]\]/gu, "$1");
  const parts = value.split(/(\$[^\n$]{1,256}\$)/gu);
  const math = parts.some((part) => part.startsWith("$") && part.endsWith("$"))
    ? await import("../../../../packages/learning-engine/src/math.ts")
    : undefined;
  for (const part of parts) {
    const markup =
      math &&
      part.startsWith("$") &&
      part.endsWith("$") &&
      math.typesetFormula(part.slice(1, -1), false);
    const parsed =
      markup &&
      new DOMParser()
        .parseFromString(markup, "text/html")
        .querySelector("math");
    text.append(
      parsed
        ? document.importNode(parsed, true)
        : document.createTextNode(part),
    );
  }
  return text;
}

async function init(root: HTMLElement) {
  const pick = <T extends HTMLElement>(selector: string) =>
    root.querySelector<T>(selector);
  const status = pick<HTMLElement>("[data-review-status]")!;
  const app = pick<HTMLElement>("[data-review-app]")!;
  const panel = pick<HTMLElement>("[data-review-output]")!;
  const actions = pick<HTMLElement>("[data-review-actions]")!;
  const session = pick<HTMLElement>("[data-review-session]")!;
  const more = pick<HTMLButtonElement>("[data-review-more]")!;
  const filter = pick<HTMLFormElement>("[data-review-filter]");
  const cardForm = pick<HTMLFormElement>("[data-card-form]");
  const deckForm = pick<HTMLFormElement>("[data-deck-form]");
  const settingsForm = pick<HTMLFormElement>("[data-review-settings]");
  const dateInput = pick<HTMLInputElement>("[data-review-day]");
  const keys = JSON.parse(root.dataset.messages!) as Record<ReviewKey, string>;
  const progress = JSON.parse(root.dataset.progress!) as ProgressMessages;
  const difficulties = JSON.parse(root.dataset.difficulties!) as string[];
  const types = JSON.parse(root.dataset.types!) as string[];
  const title = (key: ReviewKey) => keys[key];
  const page = root.dataset.review;
  const practice = root.dataset.practice;
  const locale = root.dataset.locale ?? "en";
  const zone = clockZone();
  const formatDate = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const fmt = new Intl.NumberFormat(locale);
  const percent = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  const date = (value: number) => formatDate.format(value);
  const today = () => localDay(Date.now(), zone);
  const engine = await localProgress();
  const url = new URL(location.href);
  const localePrefix = url.pathname.split("/my-learning")[0] ?? "";
  const route = (path: string) => localePrefix + "/my-learning/" + path;
  const cardEditor = pick<HTMLDetailsElement>("[data-card-editor]");
  const deckEditor = pick<HTMLDetailsElement>("[data-deck-editor]");
  const baseCatalog = practice
    ? bankData<BankCatalog>().catch(() => undefined)
    : Promise.resolve(undefined);
  const resolved = new Map<string, ReturnType<typeof locateReview>>();
  let settings = defaults();
  let settingsRevision = 0;
  let deckList: Deck[] = [];
  let editingCard: Card | undefined;
  let editingDeck: Deck | undefined;
  let linked: RecordOf<"note"> | RecordOf<"bookmark"> | undefined;
  let cursor: OrderKey | undefined;
  let epoch = 0;
  let sessionEpoch = 0;
  let busy = false;
  let filterValues = new FormData(filter ?? undefined);

  function fail(error: unknown) {
    if (error instanceof Error && error.name === "ZodError")
      notice(status, progress, "pgFailure");
    if (!status.textContent) notice(status, progress, "pgFailure");
  }
  async function update(
    work: () => unknown | Promise<unknown>,
    after?: () => void,
  ) {
    if (busy) return;
    busy = true;
    try {
      await save(status, progress, async () => work());
      after?.();
      await render();
    } catch (error) {
      fail(error);
    } finally {
      busy = false;
    }
  }
  function field(search: string) {
    return String(filterValues.get(search) ?? "").trim();
  }
  function applicable(row: Row) {
    const rowScopes = scopes(row);
    return (
      fieldNames.every((name) => {
        const raw = field(name);
        if (!raw) return true;
        if (name === "concept")
          return (
            row.content?.id === raw ||
            (row.kind === "attempt" &&
              !!row.result.concepts?.some(({ id }) => id === raw)) ||
            row.kind === "review-item"
          );
        return rowScopes.includes(
          name +
            "=" +
            (name === "country" ? raw.toUpperCase() : raw.split("@")[0]!),
        );
      }) &&
      (!field("deck") ||
        (row.kind === "review-card" && row.decks.includes(field("deck")))) &&
      (!field("reason") ||
        (row.kind === "review-item" && row.reason === field("reason"))) &&
      (!field("from") || row.day >= field("from")) &&
      (!field("to") || row.day <= field("to"))
    );
  }
  function primaryScope() {
    if (field("deck")) return reviewRef(field("deck"));
    const scope = fieldNames.find((name) => name !== "concept" && field(name));
    const raw = scope && field(scope);
    return raw && scope
      ? scope +
          "=" +
          (scope === "country" ? raw.toUpperCase() : raw.split("@")[0]!)
      : undefined;
  }
  function selectionOptions(): Search {
    return {
      scope: primaryScope(),
      from: field("from") || undefined,
      to: field("to") || undefined,
      filter: applicable,
    };
  }
  function listHead(name: string, value: string | number) {
    const row = node("div");
    row.append(
      node("dt", name),
      node("dd", typeof value === "number" ? fmt.format(value) : value),
    );
    return row;
  }
  function details(values: [string, string | number][]) {
    const box = node("dl");
    box.className = "rv-metrics";
    box.append(...values.map(([key, value]) => listHead(key, value)));
    return box;
  }
  function link(caption: string, destination: string) {
    const result = node("a", caption);
    result.href = destination;
    return result;
  }
  function state(item: ReviewItem) {
    if (item.control === "paused") return title("rvPaused");
    if (item.control === "excluded") return title("rvExcluded");
    if (
      item.kind === "review-item" &&
      item.reason === "resolved" &&
      !item.manual
    )
      return title("rvResolved");
    if (item.schedule.state === "new") return title("rvNew");
    if (item.schedule.state === "relearning") return title("rvRelearning");
    if (item.schedule.state === "learning") return title("rvLearning");
    return item.schedule.dueAt < Date.now()
      ? title("rvOverdue")
      : title("rvScheduled");
  }
  function controls(item: ReviewItem) {
    const modify = (opts: Parameters<typeof engine.review.adjust>[2]) =>
      update(() => engine.review.adjust(item.id, item.revision, opts));
    const move = node("input");
    move.type = "date";
    move.value = localDay(item.schedule.dueAt, zone);
    move.setAttribute("aria-label", title("rvAdjust"));
    move.className = "ds-control";
    return group(
      button(title(item.control === "active" ? "rvPause" : "rvResume"), () =>
        modify({ control: item.control === "active" ? "paused" : "active" }),
      ),
      button(title("rvExclude"), () => modify({ control: "excluded" })),
      button((item.important ? "✓ " : "") + title("rvImportant"), () =>
        modify({ important: !item.important }),
      ),
      button(title("rvReset"), () => {
        if (confirm(progress.pgConfirm)) return modify({ reset: true });
      }),
      move,
      button(title("rvAdjust"), () => {
        if (move.value && move.checkValidity()) {
          const instant =
            dayEnd(
              isoDay(Date.parse(move.value + "T00:00:00Z") - dayMs),
              zone,
            ) + 1;
          return modify({ dueAt: Math.max(0, instant) });
        }
      }),
    );
  }
  async function bankInfo(source: Attempt) {
    const catalog = await baseCatalog;
    const id = source.result.replay?.rule.id ?? source.content.id;
    if (!catalog) return;
    if (!resolved.has(id))
      resolved.set(
        id,
        locateReview(catalog, id).catch(() => undefined),
      );
    return resolved.get(id);
  }
  function remedy(
    item: Item,
    source: Attempt,
    known: Awaited<ReturnType<typeof bankInfo>>,
    choice?: Context["difficulty"],
  ) {
    const original = source.result.replay ? known?.rule : known?.fixed;
    const exact =
      original &&
      sameKey(original.key, source.result.replay?.rule ?? source.content);
    if (!exact || !practice)
      return node("p", title(original ? "rvRevised" : "rvUnavailable"));
    if (
      item.control !== "active" ||
      (item.reason === "resolved" && !item.manual)
    )
      return node("p", state(item));
    const makeLink = (caption: ReviewKey, mode: string, desired = choice) => {
      const params = new URLSearchParams({
        review: item.id,
        mode,
        count: String(Math.min(settings.problems, 20)),
      });
      if (desired) params.set("difficulty", desired);
      return link(title(caption), practice + "?" + params);
    };
    const related = makeLink("rvRelated", "related");
    const level = node("select");
    level.className = "ds-control";
    level.append(
      ...difficulty.map(
        (key, i) =>
          new Option(
            difficulties[i],
            key,
            false,
            key === (choice ?? "standard"),
          ),
      ),
    );
    level.addEventListener(
      "change",
      () =>
        (related.href = makeLink(
          "rvRelated",
          "related",
          level.value as Context["difficulty"],
        ).href),
    );
    const label = node("label", title("rvRecommendation") + " ");
    label.append(level);
    return group(
      makeLink("rvSame", "same"),
      related,
      label,
      ...(source.result.replay ? [makeLink("rvVariant", "variant")] : []),
    );
  }
  async function showMistake(item: Item) {
    const source = await engine.get(item.sourceAttempt);
    if (source?.kind !== "attempt" || (field("concept") && !applicable(source)))
      return;
    const known = await bankInfo(source);
    const name =
      known?.fixed?.title ?? known?.rule?.title ?? showKey(item.content);
    const block = node("article");
    block.className = "rv-details";
    const label = title(reasons[reviewReasons.indexOf(item.reason)]!);
    block.append(node("h2", name), node("p", label + " · " + state(item)));
    const { context, result, response } = source;
    const history = await engine.query({
      kind: "attempt",
      content: item.content.id,
      limit: 2000,
    });
    const attempts = history.records.filter(attemptGuard);
    const nearby = await engine.query({
      kind: "attempt",
      limit: 100,
      scope: context.discipline
        ? "discipline=" + context.discipline
        : undefined,
      filter: (row) =>
        row.kind === "attempt" &&
        row.context.country === context.country &&
        row.context.curriculum?.id === context.curriculum?.id,
    });
    const recommendation = evidence(
      nearby.records.filter(attemptGuard),
    ).difficulty;
    const errors = attempts.filter(
      (row) => row.result.status === "INCORRECT",
    ).length;
    const due = node("details");
    const concepts = (result.concepts ?? []).map(showKey).join(", ");
    due.append(
      node("summary", progress.pgDetails),
      details([
        [progress.pgDiscipline, context.discipline ?? "—"],
        [progress.pgCourse, showKey(context.course) || "—"],
        [progress.pgUnit, showKey(context.unit) || "—"],
        [progress.pgConcept, concepts || "—"],
        [progress.pgCountry, context.country ?? "—"],
        [progress.pgCurriculum, showKey(context.curriculum) || "—"],
        [progress.pgExam, showKey(context.exam) || "—"],
        [progress.pgLevel, context.level ?? "—"],
        [
          progress.pgType,
          context.questionType
            ? types[questionTypes.indexOf(context.questionType)]!
            : "—",
        ],
        [
          progress.pgDifficulty,
          context.difficulty
            ? difficulties[difficulty.indexOf(context.difficulty)]!
            : "—",
        ],
        [
          progress.pgAnswer,
          response?.kind === "text"
            ? response.value
            : response?.kind === "choice"
              ? response.ids.join(", ")
              : response
                ? Object.entries(response.values)
                    .map(([key, value]) => key + " " + value)
                    .join(" · ")
                : "—",
        ],
        [
          progress.pgResult,
          result.score
            ? fmt.format(result.score.earned) +
              " / " +
              fmt.format(result.score.maximum)
            : "—",
        ],
        [progress.pgDay, date(source.at)],
        [progress.pgAttempts, attempts.length],
        [title("rvWrong"), errors],
        [
          title("rvComplete"),
          item.schedule.lastReviewedAt
            ? date(item.schedule.lastReviewedAt)
            : "—",
        ],
        [title("rvNext"), date(item.schedule.dueAt)],
        ["ID", showKey(item.content)],
      ]),
    );
    const statusName = {
      CORRECT: progress.pgCorrect,
      INCORRECT: progress.pgIncorrect,
      PARTIALLY_CORRECT: progress.pgPartial,
      UNANSWERED: progress.grMissing,
      INVALID_RESPONSE: progress.grInvalid,
      DEFERRED: progress.grDeferred,
      MANUAL_REVIEW_REQUIRED: progress.grManual,
      UNAVAILABLE: progress.grUnavailable,
      EVALUATION_ERROR: progress.grError,
    };
    due.append(node("p", statusName[result.status]));
    if (
      result.reason === "missing-unit" ||
      result.reason === "incompatible-unit"
    )
      due.append(node("p", progress.pgType + " · " + result.reason));
    if (result.misconceptionTags?.length)
      due.append(
        node(
          "p",
          title("rvMisconception") +
            " · " +
            result.misconceptionTags.join(", "),
        ),
      );
    const mine = node("input");
    mine.className = "ds-control";
    mine.maxLength = 1200;
    mine.value = item.personalReason ?? "";
    const memo = node("textarea");
    memo.className = "ds-control";
    memo.maxLength = 2400;
    memo.value = item.memo ?? "";
    const reasonField = node("label", title("rvReason"));
    reasonField.append(mine);
    const noteField = node("label", title("rvMemo"));
    noteField.append(memo);
    due.append(
      reasonField,
      noteField,
      button(progress.pgSave, () =>
        update(() =>
          engine.review.adjust(item.id, item.revision, {
            personalReason: mine.value,
            memo: memo.value,
          }),
        ),
      ),
    );
    block.append(
      remedy(
        item,
        source,
        known,
        (field("difficulty") as Context["difficulty"]) || recommendation,
      ),
      due,
      controls(item),
    );
    return {
      block,
      errors,
      accuracy: result.score ? result.score.earned / result.score.maximum : -1,
      item,
    };
  }
  function editCard(card: Card) {
    if (!cardForm) return;
    editingCard = card;
    const inputs = {
      front: card.front,
      back: card.back,
      tags: card.tags.join(", "),
      locale: card.locale,
      discipline: card.context.discipline,
      country: card.context.country,
      course: showKey(card.context.course),
      unit: showKey(card.context.unit),
      curriculum: showKey(card.context.curriculum),
      concept: card.content?.id,
      contentRevision: card.content?.revision ?? 1,
    };
    Object.entries(inputs).forEach(([key, value]) =>
      fillControl(cardForm, key, value),
    );
    for (const option of cardForm.querySelectorAll<HTMLOptionElement>(
      "select[name=decks] option",
    ))
      option.selected = card.decks.includes(option.value);
    cardForm.querySelector<HTMLInputElement>("input[name=cloze]")!.checked =
      card.form === "cloze";
    cardEditor!.open = true;
    cardForm.querySelector("textarea")?.focus();
  }
  function editDeck(deck: Deck) {
    if (!deckForm) return;
    editingDeck = deck;
    fillControl(deckForm, "title", deck.title);
    fillControl(deckForm, "category", deck.category);
    for (const key of [
      "discipline",
      "course",
      "unit",
      "country",
      "curriculum",
      "exam",
    ] as const) {
      const value = deck.context[key];
      fillControl(
        deckForm,
        key,
        typeof value === "string" ? value : showKey(value),
      );
    }
    deckEditor!.open = true;
    deckForm.querySelector("input")?.focus();
  }
  function remove(row: Card | Deck) {
    if (confirm(progress.pgConfirm))
      return update(() =>
        engine.remove({ id: row.id, expected: row.revision }),
      );
  }
  function cardDisplay(card: Card) {
    const result = node("article");
    result.className = "rv-details";
    result.append(
      node("h2", card.front),
      node("p", state(card) + " · " + date(card.schedule.dueAt)),
    );
    if (card.tags.length) result.append(node("p", card.tags.join(", ")));
    const selected = deckList.filter((deck) => card.decks.includes(deck.id));
    if (selected.length)
      result.append(node("p", selected.map((deck) => deck.title).join(", ")));
    result.append(
      group(
        button(title("rvStudy"), () => beginCards([card.id])),
        button(progress.pgEdit, () => editCard(card)),
        button(progress.pgDelete, () => remove(card)),
      ),
      controls(card),
    );
    return result;
  }
  async function refreshDecks() {
    const rows = await engine.query({ kind: "review-deck", limit: 200 });
    deckList = rows.records.filter(deckGuard);
    for (const select of root.querySelectorAll<HTMLSelectElement>(
      "[data-card-decks],[data-optional-decks]",
    )) {
      const previous = new Set(
        [...select.selectedOptions].map(({ value }) => value),
      );
      select.replaceChildren(
        ...(select.multiple ? [] : [new Option(progress.pgAll, "")]),
        ...deckList.map(
          ({ title, id }) => new Option(title, id, false, previous.has(id)),
        ),
      );
    }
  }
  async function beginCards(ids?: string[]) {
    try {
      if (!ids) {
        const scope = primaryScope();
        const due = await engine.query({
          kind: "review-card",
          scope: scope ?? "reviewPhase=returning",
          due: { through: Date.now() },
          ascending: true,
          limit: 100,
          filter: (row) =>
            applicable(row) && cardGuard(row) && row.schedule.reviewCount > 0,
        });
        const fresh = settings.newCards
          ? await engine.query({
              kind: "review-card",
              scope: scope ?? "reviewPhase=new",
              due: { through: Date.now() },
              ascending: true,
              limit: settings.newCards,
              filter: (row) =>
                applicable(row) && cardGuard(row) && !row.schedule.reviewCount,
            })
          : { records: [] };
        ids = [...due.records, ...fresh.records]
          .slice(0, Math.min(100, Math.max(1, settings.minutes * 4)))
          .map(({ id }) => id);
      }
      if (!ids.length) {
        notice(status, progress, "pgNoResults");
        return;
      }
      const selection = settings.random
        ? shuffle(ids, crypto.getRandomValues(new Uint32Array(1))[0]!)
        : ids;
      await update(() =>
        engine.review.startRun(
          selection,
          primaryScope() ?? "",
          settings.minutes,
        ),
      );
      await renderSession(true);
    } catch {
      notice(status, progress, "pgFailure");
    }
  }
  async function renderSession(focus = false) {
    const pass = ++sessionEpoch;
    const run = await engine.get("review-run");
    if (run?.kind !== "review-run" || !run.active) {
      session.hidden = true;
      return;
    }
    if (!["cards", "overview"].includes(page ?? "")) return;
    const item = await engine.get(run.cards[run.position]!);
    if (pass !== sessionEpoch) return;
    const head = node("h2", title("rvSession"));
    head.tabIndex = -1;
    session.replaceChildren(
      head,
      node(
        "p",
        fmt.format(run.position + 1) +
          " / " +
          fmt.format(run.cards.length) +
          " · " +
          fmt.format(run.minutes) +
          " min",
      ),
    );
    session.hidden = false;
    const ending = button(title("rvEnd"), () =>
      update(
        () => engine.review.advanceRun(run.sessionId, run.position, true),
        () => {
          session.hidden = true;
        },
      ),
    );
    if (item?.kind !== "review-card" || item.control !== "active") {
      session.append(
        node("p", title("rvUnavailable")),
        button(progress.pgMore, async () => {
          await update(() =>
            engine.review.advanceRun(run.sessionId, run.position),
          );
          await renderSession(true);
        }),
        ending,
      );
      return;
    }
    const front = await face(item.front, item.locale, item.form, false);
    if (pass !== sessionEpoch) return;
    session.append(front);
    const reveal = button(title("rvReveal"), async () => {
      const back = await face(
        item.form === "cloze" ? item.front + "\n" + item.back : item.back,
        item.locale,
        item.form,
        true,
      );
      if (pass !== sessionEpoch) return;
      const list = group(
        ...ratings.map((rating, i) =>
          button(title(ratingNames[i]!), () => rate(item, run, rating)),
        ),
      );
      list.classList.add("rv-rating");
      reveal.replaceWith(back, list);
      back.tabIndex = -1;
      back.focus();
    });
    session.append(reveal, ending);
    if (focus) head.focus();
  }
  async function rate(card: Card, run: RecordOf<"review-run">, rating: Rating) {
    await update(() =>
      engine.review.rate({
        id: card.id,
        expected: card.revision,
        eventId: crypto.randomUUID(),
        sessionId: run.sessionId,
        position: run.position,
        rating,
        at: Date.now(),
      }),
    );
    await renderSession(true);
  }
  const empty = () => node("p", progress.pgEmpty);
  const recordTable = (labels: string[], values: (string | number)[][]) => {
    const region = node("div");
    region.className = "ds-table-wrap";
    region.tabIndex = 0;
    region.setAttribute("role", "region");
    region.setAttribute("aria-label", root.querySelector("h1")!.textContent!);
    const table = node("table");
    table.className = "ds-table";
    const head = node("thead");
    const header = node("tr");
    for (const x of labels) {
      const th = node("th", x);
      th.scope = "col";
      header.append(th);
    }
    head.append(header);
    table.append(head);
    const body = node("tbody");
    for (const record of values) {
      const tr = node("tr");
      tr.append(
        ...record.map((x) =>
          node("td", typeof x === "number" ? fmt.format(x) : x),
        ),
      );
      body.append(tr);
    }
    table.append(body);
    region.append(table);
    return region;
  };
  async function statistics() {
    const events = (
      await engine.query({
        ...selectionOptions(),
        kind: "review-event",
        limit: 2000,
      })
    ).records.filter(
      (row): row is RecordOf<"review-event"> => row.kind === "review-event",
    );
    const current = await Promise.all(
      events.flatMap((event) =>
        event.outcome.kind === "objective"
          ? [engine.get(event.outcome.attempt)]
          : [],
      ),
    );
    const objectives = current.filter(
      (row): row is Attempt => row?.kind === "attempt",
    );
    const scoped = Boolean(
      primaryScope() || field("concept") || field("reason"),
    );
    const count = (kind?: "self" | "objective") =>
      scoped
        ? events.filter((row) => !kind || row.outcome.kind === kind).length
        : engine.review.completed(
            field("from") || undefined,
            field("to") || undefined,
            kind,
          );
    const tally = (mode: "same" | "variant" | "related") => {
      const results = objectives.filter(
        (row) =>
          row.review?.mode === mode &&
          row.result.score &&
          row.result.status !== "UNANSWERED" &&
          !row.hint &&
          !row.explanationViewed &&
          !row.result.assisted,
      );
      return (
        fmt.format(
          results.filter((row) => row.result.status === "CORRECT").length,
        ) +
        " / " +
        fmt.format(results.length)
      );
    };
    return [
      details([
        [title("rvComplete"), await count()],
        [progress.pgToday, events.filter((row) => row.day === today()).length],
        [title("rvQuestion"), await count("objective")],
        [
          title("rvCardQueue"),
          await engine.review.count(Date.now(), primaryScope(), "review-card"),
        ],
        [title("rvSelf"), await count("self")],
        [title("rvSame"), tally("same")],
        [title("rvRelated"), tally("related")],
        [title("rvVariant"), tally("variant")],
        [
          progress.pgAssisted,
          objectives.filter(
            (row) => row.hint || row.explanationViewed || row.result.assisted,
          ).length,
        ],
      ]),
      recordTable(
        [
          progress.pgDay,
          progress.pgType,
          progress.pgResult,
          progress.pgDiscipline,
        ],
        events
          .slice(0, 30)
          .map((row) => [
            row.day,
            title(row.outcome.kind === "self" ? "rvSelf" : "rvObjective"),
            row.outcome.kind === "self"
              ? title(ratingNames[ratings.indexOf(row.outcome.rating)]!)
              : row.outcome.status,
            row.context.discipline ?? "—",
          ]),
      ),
    ];
  }
  async function weaknesses() {
    const source = (
      await engine.query({ ...selectionOptions(), kind: "attempt", limit: 500 })
    ).records.filter(attemptGuard);
    const buckets = new Map<string, Attempt[]>();
    for (const attempt of source) {
      const keys = [
        ...scopes(attempt).filter((scope) => !scope.startsWith("status=")),
        ...(attempt.result.concepts ?? []).map(showKey),
      ];
      for (const key of keys) {
        const collection = buckets.get(key) ?? [];
        collection.push(attempt);
        buckets.set(key, collection);
      }
    }
    const rows = [
      ["—", source] as const,
      ...[...buckets.entries()].sort(([a], [b]) => a.localeCompare(b)),
    ].slice(0, 80);
    return [
      node("p", title("rvEvidenceWindow")),
      recordTable(
        [
          progress.pgFacet,
          progress.pgAttempts,
          progress.pgIndependent,
          progress.pgAccuracy,
          progress.pgPartial,
          progress.pgAssisted,
          progress.pgResult,
          title("rvRecommendation"),
          progress.pgState,
        ],
        rows.map(([label, list]) => {
          const values = evidence(list);
          return [
            label,
            values.observations,
            values.count,
            values.accuracy === undefined
              ? "—"
              : percent.format(values.accuracy),
            values.partial,
            values.assisted,
            values.score === undefined ? "—" : percent.format(values.score),
            difficulties[difficulty.indexOf(values.difficulty)]!,
            title(
              values.status === "insufficient"
                ? "rvNoEvidence"
                : values.status === "needs-practice"
                  ? "rvPracticeMore"
                  : "rvObserved",
            ),
          ];
        }),
      ),
    ];
  }
  async function calendar() {
    const day = dateInput?.value || today();
    const end = dayEnd(day, zone),
      start = dayEnd(isoDay(Date.parse(day + "T00:00:00Z") - dayMs), zone) + 1;
    const [plans, completed, study] = await Promise.all([
      engine.query({
        due: { after: start, through: end },
        limit: 100,
        ascending: true,
      }),
      engine.query({ kind: "review-event", from: day, to: day, limit: 100 }),
      engine.daily("", day, day),
    ]);
    const upcoming = await engine.review.count(
      end,
      undefined,
      undefined,
      start,
    );
    const week = [];
    for (let i = -3; i <= 3; i++) {
      const value = isoDay(Date.parse(day + "T00:00:00Z") + i * dayMs);
      const from =
        dayEnd(isoDay(Date.parse(value + "T00:00:00Z") - dayMs), zone) + 1;
      week.push([
        value,
        await engine.review.count(
          dayEnd(value, zone),
          undefined,
          undefined,
          from,
        ),
      ]);
    }
    const days = node("ul");
    for (const [value, count] of week as [string, number][]) {
      const list = node("li");
      list.append(
        button(value + " · " + fmt.format(count), () => {
          dateInput!.value = value;
          void render();
        }),
      );
      days.append(list);
    }
    return [
      days,
      details([
        [title("rvFuture"), upcoming],
        [title("rvHistory"), completed.records.length],
        [
          progress.pgActiveMinutes,
          (study[0]?.counts.milliseconds ?? 0) / 60000,
        ],
      ]),
      recordTable(
        [progress.pgType, progress.pgRecord, title("rvNext")],
        plans.records
          .filter(isReviewItem)
          .map((row) => [
            title(row.kind === "review-card" ? "rvCards" : "rvQuestion"),
            row.kind === "review-card" ? row.front : showKey(row.content),
            date(row.schedule.dueAt),
          ]),
      ),
      recordTable(
        [progress.pgType, progress.pgDay],
        completed.records
          .filter((row) => row.kind === "review-event")
          .map((row) => [
            title(row.outcome.kind === "self" ? "rvSelf" : "rvObjective"),
            date(row.at),
          ]),
      ),
    ];
  }
  function isoDay(at: number) {
    return new Date(at).toISOString().slice(0, 10);
  }
  async function render(append = false) {
    const pass = ++epoch;
    filterValues = new FormData(filter ?? undefined);
    const configured = await engine.get("review-settings");
    if (configured?.kind === "review-settings") {
      settings = configured;
      settingsRevision = configured.revision;
    } else {
      settings = defaults();
      settingsRevision = 0;
    }
    let items: Node[];
    let next: OrderKey | undefined;
    if (page === "mistakes") {
      const sort = field("sort"),
        due =
          filter?.querySelector<HTMLInputElement>("input[name=due]")?.checked ||
          sort === "due";
      const query = await engine.query({
        ...selectionOptions(),
        kind: "review-item",
        due: due
          ? {
              through:
                sort === "due" &&
                !filter?.querySelector<HTMLInputElement>("input[name=due]")
                  ?.checked
                  ? 253_402_300_799_999
                  : Date.now(),
            }
          : undefined,
        limit: 25,
        ascending: sort === "oldest" || due,
        after: append ? cursor : undefined,
      });
      const shown = (
        await Promise.all(query.records.filter(itemGuard).map(showMistake))
      ).filter((value) => value !== undefined);
      if (sort === "mistakes") shown.sort((a, b) => b.errors - a.errors);
      if (sort === "accuracy") shown.sort((a, b) => a.accuracy - b.accuracy);
      if (sort === "difficulty")
        shown.sort(
          (a, b) =>
            difficulty.indexOf(a.item.context.difficulty ?? "standard") -
            difficulty.indexOf(b.item.context.difficulty ?? "standard"),
        );
      items = shown.map(({ block }) => block);
      next = query.next;
    } else if (page === "cards") {
      await refreshDecks();
      const query = await engine.query({
        ...selectionOptions(),
        kind: "review-card",
        limit: 25,
        after: append ? cursor : undefined,
      });
      items = query.records.filter(cardGuard).map(cardDisplay);
      next = query.next;
    } else if (page === "decks") {
      await refreshDecks();
      items = deckList.map((deck) => {
        const article = node("article");
        article.className = "rv-details";
        article.append(
          node("h2", deck.title),
          group(
            button(progress.pgEdit, () => editDeck(deck)),
            button(progress.pgDelete, () => remove(deck)),
            button(title("rvResetDeck"), () => {
              if (confirm(progress.pgConfirm))
                return update(() =>
                  engine.review.resetDeck(deck.id, deck.revision),
                );
            }),
            link(
              title("rvCards"),
              route("review/cards/") + "?deck=" + encodeURIComponent(deck.id),
            ),
          ),
        );
        return article;
      });
    } else if (page === "calendar") items = await calendar();
    else if (page === "statistics") items = await statistics();
    else if (page === "evidence") items = await weaknesses();
    else {
      const scope = primaryScope();
      const now = Date.now();
      const [cards, questions, overdue, completed, due] = await Promise.all([
        engine.review.count(now, scope, "review-card"),
        engine.review.count(now, scope, "review-item"),
        engine.review.count(
          dayEnd(isoDay(Date.parse(today() + "T00:00:00Z") - dayMs), zone),
          scope,
        ),
        engine.review.completed(today(), today()),
        engine.query({
          kind: "review-item",
          scope,
          due: { through: 253_402_300_799_999 },
          limit: Math.min(100, settings.problems || 1),
          ascending: true,
          filter: (row) =>
            itemGuard(row) &&
            applicable(row) &&
            settings.include.includes(row.reason),
        }),
      ]);
      const queue = due.records.filter(itemGuard);
      const next = queue[0]?.schedule.dueAt;
      items = [
        details([
          [title("rvCardQueue"), cards],
          [title("rvQuestion"), questions],
          [title("rvOverdue"), overdue],
          [title("rvComplete"), completed],
          [title("rvNext"), next ? date(next) : "—"],
        ]),
      ];
      const questionQueue = node("div");
      questionQueue.append(
        node("h2", title("rvQuestion")),
        node("p", title("rvQuestionLimitNotice")),
      );
      const eligible = queue.filter((row) => row.schedule.dueAt <= now);
      if (settings.problems && eligible.length) {
        const seen = new Set<string>();
        const available: string[] = [];
        const ordered = settings.random
          ? shuffle(eligible, crypto.getRandomValues(new Uint32Array(1))[0]!)
          : eligible;
        for (const item of ordered
          .filter((row) => {
            if (seen.has(row.content.id)) return false;
            seen.add(row.content.id);
            return true;
          })
          .slice(0, 20)) {
          const source = await engine.get(item.sourceAttempt);
          if (source?.kind !== "attempt") continue;
          const linked = await bankInfo(source);
          const original = source.result.replay ? linked?.rule : linked?.fixed;
          if (
            practice &&
            original &&
            sameKey(original.key, source.result.replay?.rule ?? source.content)
          )
            available.push(item.id);
          else continue;
          const subgroup = node("article");
          subgroup.append(
            node(
              "h3",
              linked?.fixed?.title ??
                linked?.rule?.title ??
                showKey(item.content),
            ),
            remedy(item, source, linked),
          );
          questionQueue.append(subgroup);
        }
        if (available.length && practice)
          questionQueue.prepend(
            link(
              title("rvQuestion"),
              practice +
                "?reviewQueue=" +
                encodeURIComponent(available.join(",")),
            ),
          );
        else questionQueue.append(node("p", title("rvUnavailable")));
      } else questionQueue.append(empty());
      items.push(questionQueue);
    }
    if (pass !== epoch) return;
    if (!append) panel.replaceChildren();
    panel.append(...(items.length ? items : append ? [] : [empty()]));
    cursor = next;
    more.hidden = !next;
  }
  filter?.addEventListener("submit", (event) => {
    event.preventDefault();
    void render().catch(fail);
  });
  more.addEventListener("click", () => void render(true).catch(fail));
  if (dateInput) {
    dateInput.value = url.searchParams.get("day") || today();
    if (!dateInput.value) dateInput.value = today();
    dateInput.addEventListener("change", () => void render().catch(fail));
  }
  if (settingsForm) {
    const previous = await engine.get("review-settings");
    if (previous?.kind === "review-settings") {
      settings = previous;
      settingsRevision = previous.revision;
    }
    for (const name of ["problems", "newCards", "minutes"] as const)
      fillControl(settingsForm, name, settings[name]);
    for (const key of ["worldwide", "random"] as const)
      settingsForm.querySelector<HTMLInputElement>(
        'input[name="' + key + '"]',
      )!.checked = settings[key];
    for (const field of settingsForm.querySelectorAll<HTMLInputElement>(
      "input[name=include]",
    ))
      field.checked = settings.include.includes(field.value as Item["reason"]);
    settingsForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const data = new FormData(settingsForm);
      void update(() =>
        engine.review.settings(
          {
            problems: Number(data.get("problems")),
            newCards: Number(data.get("newCards")),
            minutes: Number(data.get("minutes")),
            worldwide: data.has("worldwide"),
            random: data.has("random"),
            include: data.getAll("include") as Settings["include"],
            context: currentContext(),
          },
          settingsRevision,
        ),
      );
    });
  }
  if (cardForm) {
    const source = url.searchParams.get("source");
    if (source) {
      const row = await engine.get(source);
      if (row?.kind === "bookmark" || row?.kind === "note") {
        linked = row;
        cardEditor!.open = true;
        pick<HTMLElement>("[data-source-message]")!.hidden = false;
      }
    }
    cardForm.addEventListener("reset", () => {
      editingCard = undefined;
    });
    cardForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const data = new FormData(cardForm);
      const old = editingCard;
      void update(
        async () => {
          const lang = formValue(cardForm, "locale");
          const context = readContext(
            cardForm,
            old?.context ?? linked?.context,
          );
          const front = formValue(cardForm, "front"),
            back = formValue(cardForm, "back");
          const draft = {
            front,
            back,
            form: data.has("cloze") ? ("cloze" as const) : ("recall" as const),
            tags: formValue(cardForm, "tags")
              .split(",")
              .map((value) => value.trim())
              .filter(Boolean),
            decks: data.getAll("decks") as string[],
            context,
            content:
              toKey(
                formValue(cardForm, "concept") || formValue(cardForm, "unit"),
                Number(data.get("contentRevision")) || 1,
              ) ?? linked?.content,
            locale: lang ? localeCode.parse(lang) : undefined,
            linked: old?.linked ?? linked?.id,
          };
          await engine.review.card(
            draft,
            old?.id,
            old?.revision,
            undefined,
            data.has("reverse"),
          );
        },
        () => {
          linked = undefined;
          cardForm.reset();
          cardEditor!.open = false;
        },
      );
    });
  }
  if (deckForm) {
    deckForm.addEventListener("reset", () => {
      editingDeck = undefined;
    });
    deckForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const old = editingDeck;
      void update(
        () =>
          engine.review.deck(
            {
              title: formValue(deckForm, "title"),
              context: readContext(deckForm, old?.context),
              category: formValue(deckForm, "category") as Deck["category"],
            },
            old?.id,
            old?.revision,
          ),
        () => {
          deckForm.reset();
          deckEditor!.open = false;
        },
      );
    });
  }
  if (page === "overview" || page === "cards") {
    const run = await engine.get("review-run");
    actions.append(button(title("rvStudy"), () => beginCards()));
    if (run?.kind === "review-run" && run.active)
      actions.append(
        button(title("rvResumeSession"), () => renderSession(true)),
      );
    if (page === "overview")
      actions.append(
        link(title("rvMistakes"), route("mistakes/")),
        link(title("rvWeakness"), route("review/evidence/")),
        link(title("rvCalendar"), route("review/calendar/")),
      );
  }
  const network = () => {
    pick<HTMLElement>("[data-review-offline]")!.hidden = navigator.onLine;
  };
  globalThis.addEventListener("offline", network);
  globalThis.addEventListener("online", network);
  network();
  await refreshDecks();
  if (filter && url.searchParams.has("deck"))
    fillControl(filter, "deck", url.searchParams.get("deck") ?? "");
  if (filter && url.searchParams.has("concept"))
    fillControl(filter, "concept", url.searchParams.get("concept") ?? "");
  app.hidden = false;
  status.textContent = engine.store.persistent ? "" : title("rvTemporary");
  if (!engine.store.persistent) temporaryBackup(status, progress);
  const backlog = await engine.review.backfill();
  await render();
  document.addEventListener(studyChanged, () => {
    if (!busy) void render().catch(fail);
  });
  async function catchUp() {
    if (await engine.review.backfill())
      globalThis.setTimeout(() => void catchUp().catch(fail), 0);
    else await render();
  }
  if (backlog) void catchUp().catch(fail);
}

for (const container of document.querySelectorAll<HTMLElement>(
  "[data-review]",
)) {
  void init(container).catch(() => {
    const status = container.querySelector<HTMLElement>("[data-review-status]");
    if (status)
      notice(
        status,
        JSON.parse(container.dataset.progress!) as ProgressMessages,
        "pgFailure",
      );
  });
}
