import { assessmentBlueprint } from "../../../../packages/progress-engine/src/planning-model.ts";
import {
  attemptId,
  type RecordOf,
} from "../../../../packages/progress-engine/src/model.ts";
import {
  examEntries,
  examId,
  examResultId,
  timeLeft,
  type Exam,
  type Draft,
} from "../../../../packages/progress-engine/src/planning.ts";
import {
  assessEvidence,
  compose,
  nextDiagnostic,
  orderedChoices,
  resultScore,
  type Blueprint,
} from "../../../../packages/planning-engine/src/assessment.ts";
import { evidence } from "../../../../packages/review-engine/src/recommend.ts";
import type { Response } from "../../../../packages/assessment-engine/src/contracts.ts";
import { answerFields, examBank, makeEvent } from "./exam-bank.ts";
import {
  box,
  contextFrom,
  control,
  el,
  field,
  get,
  link,
  reference,
  table,
  value,
  type StudyUI,
} from "./planning-ui.ts";

const attempt = (item: unknown): item is RecordOf<"attempt"> =>
  Boolean(
    item &&
    typeof item === "object" &&
    "kind" in item &&
    item.kind === "attempt",
  );
const session = (item: unknown): item is Exam =>
  Boolean(
    item &&
    typeof item === "object" &&
    "kind" in item &&
    item.kind === "exam-session",
  );
function formatClock(left: number) {
  const seconds = Math.ceil(left / 1000);
  return [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
function filterTarget(data: FormData) {
  const curriculum = reference(value(data, "curriculum"));
  const exam = reference(value(data, "exam"));
  return {
    discipline: value(data, "discipline"),
    course: value(data, "course")?.split("@")[0],
    unit: value(data, "unit")?.split("@")[0],
    concept: value(data, "concept"),
    objective: value(data, "objective"),
    prerequisite: value(data, "prerequisite"),
    level: value(data, "level") ? Number(get(data, "level")) : undefined,
    difficulty: value(data, "difficulty"),
    type: value(data, "type"),
    country: value(data, "country")?.toUpperCase(),
    subdivision: value(data, "subdivision")?.toUpperCase(),
    curriculum: curriculum?.id,
    curriculumRevision: value(data, "curriculum")?.includes("@")
      ? curriculum?.revision
      : undefined,
    exam: exam?.id,
    examRevision: value(data, "exam")?.includes("@")
      ? exam?.revision
      : undefined,
  };
}
function createBlueprint(data: FormData, diagnostic: boolean): Blueprint {
  const count = Number(get(data, "count")),
    target = filterTarget(data);
  const entered = get(data, "sections");
  const sections = entered
    ? entered
        .split(/\r?\n/u)
        .filter(Boolean)
        .map((line) => {
          const [id, size, points, penalty, minutes, ...facets] = line
            .split(",")
            .map((field) => field.trim());
          const target = Object.fromEntries(
            facets.map((facet) => {
              const [field, value, extra] = facet.split("=");
              if (!field || !value || extra !== undefined)
                throw new Error("Invalid section filter");
              return [field, field === "level" ? Number(value) : value];
            }),
          );
          return {
            id,
            count: Number(size),
            points: Number(points ?? 1),
            penalty: Number(penalty ?? 0),
            minutes: minutes ? Number(minutes) : undefined,
            target,
          };
        })
    : [{ id: "overall", count, points: 1, penalty: 0, target: {} }];
  return assessmentBlueprint.parse({
    id: diagnostic ? "diagnostic" : "custom-assessment",
    revision: 1,
    purpose: diagnostic ? "diagnostic" : get(data, "purpose") || "mock",
    count,
    mode: get(data, "mode"),
    seed: Number(get(data, "seed")),
    order: data.has("order"),
    choices: data.has("choices"),
    target,
    sections,
    time: {
      minutes: Number(get(data, "minutes")),
      extra: Number(get(data, "extra")),
      pause: data.has("pause"),
      back: data.has("back"),
      expiration: data.has("end") ? "end" : "submit",
    },
    tools: [],
    disclosure: "after-submit",
    unseen: data.has("unseen"),
    excludeMistakes: data.has("exclude"),
  });
}

export async function examinations(ui: StudyUI, page: string) {
  const { root, pick, output, engine, labels, msg, path, say, fail } = ui;
  const bank = examBank();
  const builder = pick<HTMLFormElement>("[data-pl-blueprint]");
  if (
    builder &&
    ui.url.searchParams.has("exam") &&
    !ui.url.searchParams.has("session")
  ) {
    for (const name of [
      "title",
      "exam",
      "curriculum",
      "country",
      "subdivision",
      "minutes",
      "count",
      "sections",
    ])
      field(builder, name, ui.url.searchParams.get(name)?.slice(0, 160));
    field(builder, "mode", "fixed");
  }
  const level = pick<HTMLFormElement>("[data-pl-level]");
  const id = ui.url.searchParams.get("session");
  const localBank = root.dataset.bank === "available";
  const nav = (name: string, id: string) =>
    path(name + "/") + "?session=" + encodeURIComponent(id);
  const statuses: Record<string, string> = {
    CORRECT: labels.pgCorrect,
    INCORRECT: labels.pgIncorrect,
    PARTIALLY_CORRECT: labels.pgPartial,
    UNANSWERED: labels.grMissing,
    INVALID_RESPONSE: labels.grInvalid,
    DEFERRED: labels.grDeferred,
    MANUAL_REVIEW_REQUIRED: labels.grManual,
    UNAVAILABLE: labels.grUnavailable,
    EVALUATION_ERROR: labels.grError,
  };
  const toStatus = (status: string) => statuses[status] ?? status;
  const toEvidence = (state: string) =>
    msg(
      state === "sufficient"
        ? "plSufficient"
        : state === "limited"
          ? "plLimited"
          : state === "unavailable"
            ? "plUnassessed"
            : "plInsufficient",
    );
  const time = (at: number) =>
    new Intl.DateTimeFormat(ui.locale, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(at);
  let current: Exam | undefined;
  let busy = false;
  let input: Response | undefined;
  let waiting = false;
  let expiresWithGrade = false;
  let revision = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let initialized = performance.now();
  let contentEpoch = 0;
  const live = el("p");
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");
  const shell = el("div");
  shell.className = "pl-panel";
  const releaseTimer = () => {
    globalThis.clearInterval(timer);
    timer = undefined;
    globalThis.clearTimeout(debounce);
  };

  async function history() {
    const records = (
      await engine.query({ kind: "exam-session", limit: 50 })
    ).records.filter(session);
    output.replaceChildren(el("h2", msg("plHistory")));
    for (const row of records) {
      const article = el("article");
      article.className = "pl-row";
      article.append(
        el("h3", row.title),
        el(
          "p",
          time(row.started) +
            " · " +
            row.entries.length +
            " · " +
            (row.phase === "active"
              ? msg("plResume")
              : row.phase === "sealed"
                ? msg("plSealed")
                : msg("plFinished")),
        ),
        link(
          msg(row.phase === "finished" ? "plReport" : "plResume"),
          nav(row.phase === "finished" ? "results" : "session", row.sessionId),
        ),
      );
      output.append(article);
    }
    if (!records.length) output.append(el("p", labels.pgEmpty));
  }
  level?.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(level),
      context = contextFrom(data),
      key = "level:" + context.discipline;
    void (async () => {
      const old = await engine.get(key);
      await ui.save(() =>
        engine.planning.level(
          context,
          Number(get(data, "level")),
          old?.revision ?? 0,
        ),
      );
    })().catch(fail);
  });
  pick("[data-pl-evidence]")?.addEventListener("click", () => {
    if (!level) return;
    const data = new FormData(level);
    const field = get(data, "discipline");
    void (async () => {
      const history = await engine.query({
        kind: "attempt",
        scope: "discipline=" + field,
        limit: 500,
      });
      const declared = await engine.get("level:" + field);
      const observations = evidence(history.records.filter(attempt));
      output.replaceChildren(
        el("h2", msg("plEvidence")),
        el(
          "p",
          labels.pgIndependent +
            " · " +
            observations.count +
            " / " +
            observations.observations,
        ),
        el(
          "p",
          toEvidence(
            observations.count < 3
              ? "insufficient"
              : observations.count < 8
                ? "limited"
                : "sufficient",
          ),
        ),
        ...(declared?.kind === "diagnostic-level"
          ? [el("p", msg("plCurrent") + " · " + declared.level)]
          : []),
        el("p", msg("plRecommendations") + " · " + observations.difficulty),
        link(labels.pgDueReview, ui.prefix + "/my-learning/review/evidence/"),
      );
    })().catch(fail);
  });
  builder?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!localBank) {
      output.prepend(el("p", msg("plNoContent")));
      return;
    }
    if (busy) return;
    busy = true;
    const data = new FormData(builder);
    void (async () => {
      say("pgLoading");
      const blueprint = createBlueprint(data, page === "diagnostic");
      const { catalog, fixed, rules } = await bank.candidates(blueprint);
      const recent = await engine.query({
        kind: "attempt",
        scope: blueprint.target.discipline
          ? "discipline=" + blueprint.target.discipline
          : undefined,
        limit: 1000,
      });
      const attempts = recent.records.filter(attempt);
      const selected = await compose(blueprint, fixed, rules, {
        seen: new Set(attempts.map(({ content }) => content.id)),
        mistakes: new Set(
          attempts
            .filter((row) =>
              ["INCORRECT", "PARTIALLY_CORRECT"].includes(row.result.status),
            )
            .map(({ content }) => content.id),
        ),
      });
      if (blueprint.purpose === "diagnostic" && selected.picked.length) {
        const first = nextDiagnostic(selected.picked, []);
        if (first) {
          const index = selected.picked.indexOf(first);
          [selected.picked[0], selected.picked[index]] = [
            first,
            selected.picked[0]!,
          ];
        }
      }
      say(selected.picked.length ? "pgNoResults" : "pgEmpty");
      output.replaceChildren(
        el(
          "h2",
          msg("plPrepared") +
            " · " +
            selected.picked.length +
            " / " +
            blueprint.count,
        ),
        el("p", msg("plLocal") + " · " + msg("plSeed") + " " + blueprint.seed),
      );
      if (selected.shortages.length)
        output.append(
          el("p", msg("plShortage")),
          table(
            msg("plShortage"),
            [labels.pgFacet, msg("plPrepared"), msg("plCount")],
            selected.shortages.map((row) => [
              row.section,
              row.available,
              row.requested,
            ]),
          ),
        );
      if (!selected.picked.length) return;
      ui.status.textContent = "";
      output.append(
        control(
          msg("plGo"),
          async () => {
            if (busy) return;
            busy = true;
            try {
              if (!engine.store.persistent) {
                say("pgTemporary");
                return;
              }
              const saved = await ui.save(() =>
                engine.planning.start({
                  title: get(data, "title"),
                  blueprint,
                  release: catalog.release,
                  context: contextFrom(data),
                  entries: selected.picked.map((row) => ({
                    ...row,
                    choiceOrder: [],
                    marked: false,
                    opened: false,
                  })),
                }),
              );
              location.assign(nav("session", saved.sessionId));
            } catch (error) {
              fail(error);
            } finally {
              busy = false;
            }
          },
          true,
        ),
      );
    })()
      .catch(fail)
      .finally(() => {
        busy = false;
      });
  });

  function setQuestionStep(
    action: HTMLButtonElement,
    position: number,
    entry: Draft,
  ) {
    action.textContent =
      String(position + 1) + (entry.marked ? " *" : entry.response ? " ✓" : "");
    action.setAttribute(
      "aria-label",
      String(position + 1) +
        " · " +
        (entry.marked
          ? msg("plMarked")
          : entry.response
            ? labels.pgSaved
            : msg("plUnanswered")),
    );
  }
  const answeredCount = (exam: Exam) =>
    exam.entries.filter(({ response }) => response !== undefined).length;
  async function commit(
    change: Parameters<typeof engine.planning.update>[2] = {},
    shouldShow = false,
  ) {
    if (!current) return;
    const old = current;
    const answerRevision = revision;
    const savingAnswer = waiting;
    const next = await engine.planning.update(
      old.sessionId,
      old.revision,
      {
        ...change,
        ...(savingAnswer ? { saveResponse: true, response: input } : {}),
      },
      Date.now(),
      Math.max(0, Math.round(performance.now() - initialized)),
    );
    if (answerRevision === revision) waiting = false;
    initialized = performance.now();
    current = next;
    if (
      shouldShow ||
      next.phase !== old.phase ||
      next.position !== old.position
    )
      await renderSession();
    else if (savingAnswer) {
      const progress = shell.querySelector("progress");
      if (progress) progress.value = answeredCount(next);
      const position = next.position;
      const button = shell.querySelector<HTMLButtonElement>(
        `[data-question-step="${position}"]`,
      );
      if (button) setQuestionStep(button, position, next.entries[position]!);
    }
    return next;
  }
  async function perform(work: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    try {
      await work();
    } catch (error) {
      fail(error);
    } finally {
      busy = false;
    }
  }
  function storePending() {
    globalThis.clearTimeout(debounce);
    debounce = setTimeout(() => {
      if (!waiting) return;
      if (busy) {
        storePending();
        return;
      }
      void perform(async () => {
        await commit();
        say(engine.store.persistent ? "pgSaved" : "pgTemporary");
      });
    }, 160);
  }
  async function gradeAttempt(exam: Exam, position: number, force: boolean) {
    const entry = exam.entries[position]!;
    if (entry.excluded) return;
    if (!force && (await engine.get(attemptId(exam.sessionId, position))))
      return;
    const { result, context, concepts, misconceptions } = await bank.grade(
      exam,
      entry,
    );
    const event = makeEvent(exam, entry, result);
    await engine.evaluation({
      event: { ...event, response: entry.response },
      ordinal: position,
      context,
      assessment:
        exam.blueprint.purpose === "diagnostic" ? "diagnostic" : "exam",
      assessmentVersion: exam.blueprint.revision,
      hint: false,
      explanationViewed: false,
      concepts,
      misconceptionTags: misconceptions,
    });
  }
  async function grading(exam: Exam, force = false) {
    if (
      exam.phase === "active" ||
      exam.reason === "unavailable" ||
      (exam.reason === "expired" && exam.blueprint.time.expiration === "end")
    )
      return;
    await perform(async () => {
      say("pgSaving");
      for (const entry of examEntries(exam))
        await gradeAttempt(exam, exam.entries.indexOf(entry), force);
      await ui.save(() =>
        engine.planning.result(exam.sessionId, exam.revision),
      );
      location.assign(nav("results", exam.sessionId));
    });
  }
  async function diagnostic() {
    await perform(async () => {
      const next = await commit();
      if (!next || next.phase !== "active") return;
      const entry = next.entries[next.position]!;
      const { result } = await bank.grade(next, entry, true);
      const earlier = next.entries.slice(0, next.position).flatMap((item) =>
        item.observed
          ? [
              {
                state: item.observed,
                identity: item.identity,
                difficulty: item.difficulty,
              },
            ]
          : [],
      );
      const proposed = nextDiagnostic(next.entries.slice(next.position + 1), [
        ...earlier,
        {
          state: result.status,
          identity: entry.identity,
          difficulty: entry.difficulty,
        },
      ]);
      await commit(
        {
          observed: result.status,
          ...(proposed
            ? { next: next.entries.indexOf(proposed) }
            : { submit: true }),
        },
        true,
      );
    });
  }
  function setTimerLabel(block: HTMLElement, exam: Exam) {
    const times = timeLeft(
      exam,
      Date.now(),
      Math.max(0, Math.round(performance.now() - initialized)),
    );
    block.textContent =
      (times.left === undefined
        ? msg("plUntimed")
        : msg("plTimer") + " " + formatClock(times.left)) +
      (times.sectionLeft === undefined
        ? ""
        : " · " + msg("plSectionClock") + " " + formatClock(times.sectionLeft));
    return times;
  }
  async function renderSession() {
    releaseTimer();
    const ticket = ++contentEpoch;
    const exam = current;
    if (!exam) return;
    output.replaceChildren(
      el("h2", exam.title),
      el("p", msg("plLocal")),
      live,
      shell,
    );
    shell.replaceChildren();
    if (exam.phase !== "active") {
      live.textContent = msg(
        exam.reason === "expired"
          ? "plTimeout"
          : exam.reason === "unavailable"
            ? "plUnavailable"
            : "plSealed",
      );
      if (exam.phase === "finished")
        shell.append(link(msg("plReport"), nav("results", exam.sessionId)));
      else if (
        exam.reason !== "unavailable" &&
        !(exam.reason === "expired" && exam.blueprint.time.expiration === "end")
      )
        shell.append(control(msg("plRetry"), () => grading(exam), true));
      if (
        exam.reason === "expired" &&
        exam.blueprint.time.expiration === "submit" &&
        !expiresWithGrade
      ) {
        expiresWithGrade = true;
        globalThis.setTimeout(() => void grading(exam), 0);
      }
      return;
    }
    if (exam.entries.length < exam.blueprint.count)
      shell.append(
        el(
          "p",
          msg("plShortage") +
            " " +
            exam.entries.length +
            " / " +
            exam.blueprint.count,
        ),
      );
    const overview = el("p", msg("plAllowed") + " · " + msg("plToolsNone"));
    const seconds = el("output");
    seconds.setAttribute("aria-live", "off");
    const answered = el("progress");
    answered.max = exam.entries.length;
    answered.value = answeredCount(exam);
    answered.setAttribute("aria-label", msg("plAnswer"));
    const timerRow = box(seconds, answered);
    timerRow.classList.add("pl-clock");
    shell.append(timerRow, overview);
    let pulses = 0;
    timer = setInterval(() => {
      if (!current || current.phase !== "active") return;
      const times = setTimerLabel(seconds, current);
      if (
        times.left === 0 ||
        times.sectionLeft === 0 ||
        (++pulses % 6 === 0 && !current.clock.paused)
      )
        void perform(() => commit({}, false));
    }, 500);
    setTimerLabel(seconds, exam);
    const submit = control(
      msg("plSubmit"),
      () => {
        if (confirm(msg("plConfirm")))
          return perform(() => commit({ submit: true }, true));
      },
      true,
    );
    if (exam.blueprint.time.pause)
      shell.append(
        control(msg(exam.clock.paused ? "plResume" : "plPauseNow"), () =>
          perform(() => commit({ pause: !exam.clock.paused }, true)),
        ),
      );
    if (exam.clock.paused) {
      shell.append(el("p", msg("plSuspended")), submit);
      return;
    }
    const item = exam.entries[exam.position]!;
    const diagnosticMode = exam.blueprint.purpose === "diagnostic";
    const navigator = el("nav");
    if (!diagnosticMode) {
      navigator.className = "pl-steps";
      navigator.setAttribute("aria-label", msg("plSitting"));
      for (const [i, entry] of exam.entries.entries()) {
        const action = control("", () =>
          perform(() => commit({ position: i }, true)),
        );
        action.dataset.questionStep = String(i);
        setQuestionStep(action, i, entry);
        if (i === exam.position) action.setAttribute("aria-current", "step");
        action.disabled = !exam.blueprint.time.back && i < exam.position;
        navigator.append(action);
      }
    }
    const heading = el(
      "h3",
      String(exam.position + 1) + " / " + exam.entries.length,
    );
    heading.tabIndex = -1;
    shell.append(heading);
    let loaded: Awaited<ReturnType<typeof bank.material>>;
    try {
      loaded = await bank.material(exam, item, true);
    } catch {
      if (ticket === contentEpoch)
        shell.append(
          el("p", msg("plUnavailable")),
          control(labels.pgRetry, () => renderSession()),
          submit,
        );
      return;
    }
    if (ticket !== contentEpoch) return;
    const order = orderedChoices(
      loaded.prompt,
      (exam.blueprint.seed + exam.position) >>> 0,
      exam.blueprint.choices,
    );
    if (!item.opened) {
      await commit({ choices: order, translation: loaded.prompt.translation });
      if (ticket !== contentEpoch || current?.phase !== "active") return;
    } else if (item.choiceOrder.join(",") !== order.join(",")) {
      shell.append(el("p", msg("plUnavailable")));
      return;
    }
    const currentItem = current!.entries[current!.position]!;
    heading.textContent =
      String(exam.position + 1) +
      " / " +
      exam.entries.length +
      " · " +
      loaded.prompt.title;
    if (loaded.body) shell.append(loaded.body);
    const form = el("div");
    form.className = "pl-form";
    answerFields(
      form,
      current!,
      currentItem,
      loaded.prompt,
      msg("plAnswer"),
      (response) => {
        input = response;
        waiting = true;
        revision++;
        say("pgSaving");
        storePending();
      },
    );
    shell.append(form);
    const tool = box(
      control(msg("plClearAnswer"), () => {
        input = undefined;
        waiting = true;
        revision++;
        return perform(() => commit({}, true));
      }),
    );
    if (diagnosticMode) tool.append(control(msg("plCheck"), diagnostic, true));
    else {
      tool.append(
        control(msg("plMarked"), () =>
          perform(() => commit({ mark: !currentItem.marked }, true)),
        ),
      );
      if (exam.position > 0 && exam.blueprint.time.back)
        tool.append(
          control(msg("plPrevious"), () =>
            perform(() => commit({ position: exam.position - 1 }, true)),
          ),
        );
      if (exam.position + 1 < exam.entries.length)
        tool.append(
          control(msg("plContinue"), () =>
            perform(() => commit({ position: exam.position + 1 }, true)),
          ),
        );
    }
    if (!diagnosticMode) shell.append(navigator);
    tool.append(submit);
    shell.append(tool, el("p", msg("plGradeNotice")));
    heading.focus();
  }
  async function results(exam: Exam) {
    const saved = await engine.get(examResultId(exam.sessionId));
    if (saved?.kind !== "exam-result") {
      output.append(
        el("p", msg("plUnassessed")),
        link(msg("plResume"), nav("session", exam.sessionId)),
      );
      return;
    }
    const rows = (
      await Promise.all(saved.attempts.map((id) => engine.get(id)))
    ).filter(attempt);
    const entries = new Map(rows.map((row) => [row.ordinal, row]));
    const scored = exam.entries.flatMap((item, index) => {
      const row = entries.get(index);
      return row ? [{ item, row, score: resultScore(row.result, item) }] : [];
    });
    const seen = assessEvidence(
      scored.map(({ row, item }) => ({
        state: row.result.status,
        score: row.result.score,
        identity: item.identity,
        difficulty: item.difficulty,
        assisted: row.result.assisted,
      })),
    );
    const tally = (values: typeof scored) =>
      values.reduce(
        ({ earned, maximum }, { score }) => ({
          earned: earned + (score?.earned ?? 0),
          maximum: maximum + (score?.maximum ?? 0),
        }),
        { earned: 0, maximum: 0 },
      );
    const sum = tally(scored);
    const number = new Intl.NumberFormat(ui.locale, {
      style: "percent",
      maximumFractionDigits: 1,
    });
    const count = (status: string) =>
      rows.filter(({ result }) => result.status === status).length;
    const metrics = el("dl");
    metrics.className = "pl-metrics";
    for (const [title, description] of [
      [msg("plScore"), sum.earned.toFixed(2) + " / " + sum.maximum.toFixed(2)],
      [labels.pgCorrect, String(count("CORRECT")) + " / " + rows.length],
      [labels.pgElapsed, formatClock(saved.duration)],
    ]) {
      const item = el("div");
      item.append(el("dt", title), el("dd", description));
      metrics.append(item);
    }
    const groups = new Map<string, typeof scored>();
    for (const next of scored) {
      const context = next.row.context;
      const keys = [
        next.item.section,
        context.discipline,
        context.unit?.id,
        context.difficulty,
        context.questionType,
        ...(next.row.result.concepts ?? []).map(({ id }) => id),
      ].filter((value): value is string => Boolean(value));
      for (const key of keys) {
        const found = groups.get(key) ?? [];
        found.push(next);
        groups.set(key, found);
      }
    }
    output.replaceChildren(
      el("h2", exam.title),
      el(
        "p",
        time(saved.submitted) +
          (sum.maximum ? " · " + number.format(sum.earned / sum.maximum) : ""),
      ),
      metrics,
      el(
        "p",
        msg("plPrepared") +
          " · " +
          exam.entries.length +
          " / " +
          exam.blueprint.count +
          " · " +
          msg("plIndependent") +
          " " +
          seen.independent,
      ),
      table(
        msg("plAnswer"),
        [labels.pgResult, labels.pgAttempts],
        [
          [msg("plAnswer"), rows.filter((row) => row.response).length],
          [msg("plUnanswered"), count("UNANSWERED")],
          [labels.pgCorrect, count("CORRECT")],
          [labels.pgIncorrect, count("INCORRECT")],
          [labels.pgPartial, count("PARTIALLY_CORRECT")],
          [
            msg("plScore"),
            scored.filter(
              (row) => row.score && row.row.result.status !== "UNANSWERED",
            ).length,
          ],
          [labels.pgUnscored, scored.filter((row) => !row.score).length],
        ],
      ),
      el("p", toEvidence(seen.status)),
      el("p", msg("plPolicies")),
      control(msg("plRegrade"), () => grading(exam, true)),
      table(
        msg("plReport"),
        ["#", labels.pgResult, msg("plScore"), labels.pgRevision],
        scored.map(({ row, item, score }) => [
          row.ordinal + 1,
          toStatus(row.result.status),
          score ? score.earned.toFixed(2) + " / " + score.maximum : "—",
          item.key.id +
            "@" +
            item.key.revision +
            (row.result.policy
              ? " · " + row.result.policy.id + "@" + row.result.policy.revision
              : ""),
        ]),
      ),
      table(
        msg("plEvidence"),
        [labels.pgFacet, labels.pgAttempts, msg("plScore")],
        [...groups].slice(0, 60).map(([key, values]) => {
          const subset = tally(values);
          return [
            key,
            values.length,
            subset.earned.toFixed(2) + " / " + subset.maximum,
          ];
        }),
      ),
      el("h2", msg("plRecommendations")),
      el("p", seen.recommended ?? toEvidence(seen.status)),
      box(
        link(labels.pgDueReview, ui.prefix + "/my-learning/mistakes/"),
        link(msg("plHome"), path()),
      ),
    );
    for (const { row, item } of scored.filter(
      ({ row, item }) => row.result.answer || item.replay,
    )) {
      const details = el("details"),
        body = el("div");
      details.append(
        el(
          "summary",
          String(row.ordinal + 1) + " · " + msg("plRecommendations"),
        ),
        body,
      );
      details.addEventListener("toggle", () => {
        if (!details.open || body.childNodes.length) return;
        body.textContent = labels.pgLoading;
        void bank
          .explanation(exam, item, row.result)
          .then((node) =>
            body.replaceChildren(node ?? el("p", msg("plUnavailable"))),
          )
          .catch(() => {
            body.textContent = msg("plUnavailable");
          });
      });
      output.append(details);
    }
    output.append(
      control(labels.pgDelete, async () => {
        if (confirm(labels.pgConfirm)) {
          try {
            await ui.save(() =>
              engine.remove({ id: exam.id, expected: exam.revision }),
            );
            location.assign(path("exams/"));
          } catch (error) {
            fail(error);
          }
        }
      }),
    );
  }
  if (
    (page === "session" || page === "results") &&
    id &&
    /^[0-9a-f-]{36}$/iu.test(id)
  ) {
    const found = await engine.get(examId(id));
    if (found?.kind === "exam-session") {
      current = found;
      initialized = performance.now();
      if (page === "results") {
        await results(found);
        return;
      }
      if (found.phase === "active") {
        await commit();
        if (contentEpoch === 0) await renderSession();
      } else await renderSession();
      return;
    }
  }
  await history();
}
