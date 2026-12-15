import foundation from "../../../../content/foundation/registry.json";
import {
  identity,
  key as contentKey,
} from "../../../../packages/content-schema/src/model.ts";
import { localePath } from "../../../../packages/localization/src/routes.ts";
import { storageKey } from "../../../../packages/localization/src/preferences.ts";
import { themeStorageKey } from "../../../../packages/design-system/src/theme.ts";
import {
  clockZone,
  stamp,
  type Kind,
  type Row,
  type RecordOf,
} from "../../../../packages/progress-engine/src/model.ts";
import { progressPath } from "../../../../packages/progress-engine/src/progress.ts";
import {
  dateRange,
  dayShift,
  streak,
  totals,
  goalProgress,
  attemptDetails,
  todayIn,
} from "../../../../packages/progress-engine/src/statistics.ts";
import {
  exportBackup,
  inspectBackup,
  statisticsCsv,
} from "../../../../packages/progress-engine/src/backup.ts";
import {
  words,
  type Daily,
  type OrderKey,
  type Search,
} from "../../../../packages/progress-engine/src/store.ts";
import {
  localProgress,
  notice,
  save,
  studyChanged,
  temporaryBackup,
} from "./local.ts";
import {
  managedPath,
  progressPages,
  type ProgressKey,
  type ProgressMessages,
  type ProgressPage,
} from "./labels.ts";
import type { ReviewKey } from "./review-labels.ts";

const stateLabels: Record<string, ProgressKey> = {
  CORRECT: "pgCorrect",
  INCORRECT: "pgIncorrect",
  PARTIALLY_CORRECT: "pgPartial",
};
const evaluationLabels: Record<string, ProgressKey> = {
  ...stateLabels,
  UNANSWERED: "grMissing",
  INVALID_RESPONSE: "grInvalid",
  DEFERRED: "grDeferred",
  MANUAL_REVIEW_REQUIRED: "grManual",
  UNAVAILABLE: "grUnavailable",
  EVALUATION_ERROR: "grError",
};
const sectionKinds: Partial<Record<ProgressPage, Kind>> = {
  history: "event",
  grades: "attempt",
  bookmarks: "bookmark",
  notes: "note",
  goals: "goal",
};
const names = new Map(foundation.disciplines.map(({ id, name }) => [id, name]));
const exportTypes: Record<string, Kind[]> = {
  bookmarks: ["bookmark"],
  personal: ["note", "goal"],
  learning: [
    "event",
    "session",
    "reading",
    "attempt",
    "evaluation",
    "draft",
    "profile",
  ],
  review: ["review-card", "review-deck", "review-settings", "review-event"],
  "review-items": ["review-item", "review-event"],
  planning: [
    "study-plan",
    "study-task",
    "plan-event",
    "diagnostic-level",
    "exam-session",
    "exam-result",
    "learning-path",
    "learning-path-revision",
  ],
};
function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(text: string, click: () => void) {
  const result = element("button", text);
  result.type = "button";
  result.className = "ds-button";
  result.addEventListener("click", click);
  return result;
}
function appendTable(title: string, headers: string[], rows: string[][]) {
  const section = element("section");
  section.append(element("h2", title));
  const scroll = element("div");
  scroll.className = "ds-scroll";
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", title);
  const table = element("table");
  table.className = "pg-table";
  const head = table.createTHead().insertRow();
  for (const caption of headers) {
    const th = element("th", caption);
    th.scope = "col";
    head.append(th);
  }
  const body = table.createTBody();
  for (const cells of rows) {
    const row = body.insertRow();
    for (const entry of cells) row.insertCell().textContent = entry;
  }
  scroll.append(table);
  section.append(scroll);
  return section;
}
function download(data: string, mime: string, filename: string) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const link = element("a");
  link.href = url;
  link.download = filename;
  link.click();
  globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function init(root: HTMLElement) {
  const pick = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!;
  const page = root.dataset.progressDashboard as ProgressPage;
  const labels = JSON.parse(root.dataset.progressLabels!) as ProgressMessages;
  const recovery = JSON.parse(root.dataset.progressRecovery ?? "{}") as Record<
    string,
    string
  >;
  const locale = root.dataset.progressLocale ?? "en";
  const t = (key: ProgressKey) => labels[key];
  const review = JSON.parse(root.dataset.progressReviewLabels!) as Record<
    ReviewKey,
    string
  >;
  const href = (path: string) => localePath(path, root.dataset.progressPrefix);
  const zone = clockZone();
  const today = todayIn(zone);
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const percent = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  const civil = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const observed = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: zone,
  });
  const describeDay = (day: string) =>
    civil.format(new Date(day + "T00:00:00Z"));
  const status = pick("[data-pg-status]");
  const view = pick("[data-pg-view]");
  const filter = pick<HTMLFormElement>("[data-pg-filter]");
  const personal = pick<HTMLFormElement>("[data-pg-personal]");
  const pager = pick("[data-pg-pager]");
  const monthControl = pick<HTMLInputElement>("[data-pg-month]");
  const engine = await localProgress();
  await engine.profile();
  let serial = 0;
  let cursor: OrderKey | undefined;
  let next: OrderKey | undefined;
  let selectedDay = today;
  let editing: Row | undefined;
  let editId: string = crypto.randomUUID();
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  let writes = Promise.resolve();
  if (monthControl) monthControl.value = today.slice(0, 7);
  status.hidden = false;
  status.className = "pg-status";
  if (!engine.store.persistent) notice(status, labels, "pgTemporary");
  if (page !== "data") temporaryBackup(status, labels);
  pick("[data-pg-interactive]").hidden = false;

  function link(path: string, label: string, go = false) {
    const node = element("a", label);
    node.href = href(path) + (go ? "?resume=1" : "");
    return node;
  }
  function recordName(row: Row) {
    if (row.kind === "note" || row.kind === "goal") return row.title;
    if (row.kind === "bookmark" && row.title !== "Reading") return row.title;
    if (row.kind === "draft") return t("pgDraft");
    if (row.content?.id.startsWith("concept:")) return t("pgConcept");
    if (row.content?.id.startsWith("course:")) return t("pgCourse");
    if (row.content?.id.startsWith("unit:")) return t("pgUnit");
    return row.kind === "attempt" || row.kind === "evaluation"
      ? t("pgResult")
      : t("pgRecord");
  }
  function formQuery(): Search {
    const entries = filter ? new FormData(filter) : new FormData();
    const value = String(entries.get("value") ?? "").trim();
    const field = String(entries.get("field") ?? "");
    const rawTerm = String(entries.get("term") ?? "").trim();
    const choices = words(rawTerm);
    const range = dateRange(
      String(entries.get("period") ?? "all"),
      today,
      String(entries.get("from") ?? ""),
      String(entries.get("to") ?? ""),
    );
    return {
      ...range,
      scope:
        field && value
          ? field +
            "=" +
            (field === "tag" || field === "folder"
              ? value.normalize("NFKC").toLowerCase()
              : value)
          : undefined,
      term: choices[0],
      ascending: entries.get("sort") === "oldest",
      ...(choices.length > 1
        ? {
            filter: (row: Row) => {
              const searchable = words(
                [
                  row.content?.id,
                  row.context.discipline,
                  row.context.course?.id,
                  row.kind === "note"
                    ? row.title + " " + row.body + " " + row.tags.join(" ")
                    : row.kind === "bookmark"
                      ? row.title + " " + row.tags.join(" ")
                      : row.kind === "goal"
                        ? row.title
                        : "",
                ]
                  .filter(Boolean)
                  .join(" "),
              );
              return choices.every((word) => searchable.includes(word));
            },
          }
        : {}),
    };
  }
  function head(title: string) {
    const node = element("section");
    node.append(element("h2", title));
    return node;
  }
  function metrics(values: [ProgressKey, string | number][]) {
    const result = element("dl");
    result.className = "pg-metrics";
    for (const [label, value] of values) {
      const item = element("div");
      item.append(
        element("dt", t(label)),
        element("dd", typeof value === "number" ? number.format(value) : value),
      );
      result.append(item);
    }
    return result;
  }
  function table(data: Daily[]) {
    return appendTable(
      t("pgWeekTime"),
      [t("pgDay"), t("pgActiveMinutes"), t("pgAttempts"), t("pgCompleted")],
      data.map(({ day, counts }) => [
        describeDay(day),
        number.format(counts.milliseconds / 60000),
        number.format(counts.attempts),
        number.format(counts.completed),
      ]),
    );
  }
  function list(records: Row[]) {
    const rowsList = element("ul");
    rowsList.className = "pg-list";
    rowsList.setAttribute("role", "list");
    if (!records.length) {
      rowsList.append(element("li", t(cursor ? "pgNoResults" : "pgEmpty")));
      return rowsList;
    }
    for (const row of records) {
      const item = element("li");
      const date = new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: row.zone,
      });
      const title = element("strong", recordName(row));
      title.dir = "auto";
      item.append(title);
      const controls = element("div");
      controls.className = "ds-flex";
      item.append(controls);
      const field = names.get(row.context.discipline ?? "");
      const line = element(
        "p",
        [
          describeDay(row.day),
          field,
          row.context.country,
          row.context.level === undefined
            ? undefined
            : t("pgLevel") + " " + number.format(row.context.level),
          row.content
            ? t("pgRevision") + " " + number.format(row.content.revision)
            : undefined,
        ]
          .filter(Boolean)
          .join(" · "),
      );
      line.className = "ds-meta";
      item.append(line);
      if (row.content) {
        const archived = recovery[identity(row.content)];
        if (archived) {
          controls.append(link(archived, t("lrReplacement")));
          item.append(element("p", t("pgUnavailable")));
        } else {
          const path = progressPath(row.content, row.context.course);
          if (path) controls.append(link(path, t("pgResume"), true));
        }
      }
      if (row.kind === "reading") {
        const state = row.review
          ? "pgDueReview"
          : row.completed === row.content.revision
            ? "pgDone"
            : "pgLearning";
        item.append(element("p", t(state)));
        if (row.context.course && row.context.courseUnits)
          void engine.daily("course=" + row.context.course.id).then((data) => {
            if (!item.isConnected) return;
            const count = totals(data).completed;
            item.append(
              element(
                "p",
                t("pgCompleted") +
                  " · " +
                  number.format(count) +
                  " / " +
                  number.format(row.context.courseUnits!),
              ),
            );
          });
      }
      if (row.kind === "draft")
        controls.append(
          link(
            "/practice/?resume=" + encodeURIComponent(row.sessionId),
            t("pgDraft"),
          ),
        );
      if (row.kind === "note") {
        const body = element("p", row.body);
        body.className = "pg-note";
        body.dir = "auto";
        item.append(body);
      }
      if (row.kind === "note" || row.kind === "bookmark") {
        if (row.tags.length || (row.kind === "bookmark" && row.folder))
          item.append(
            element(
              "p",
              [row.kind === "bookmark" ? row.folder : undefined, ...row.tags]
                .filter(Boolean)
                .join(" · "),
            ),
          );
      }
      if (row.kind === "goal")
        void goalProgress(engine, row, today).then(({ value, done }) => {
          if (item.isConnected)
            item.append(
              element(
                "p",
                (row.active
                  ? done
                    ? t("pgAchieved")
                    : t("pgActive")
                  : t("pgInactive")) +
                  " · " +
                  number.format(value) +
                  " / " +
                  number.format(row.target),
              ),
            );
        });
      if (row.kind === "attempt") {
        const result = row.result;
        const state = stateLabels[result.status];
        item.append(
          element(
            "p",
            state
              ? t(state)
              : t("pgUnscored") + " · " + localizedEvaluation(result.status),
          ),
        );
        if (result.score)
          item.append(
            element(
              "p",
              number.format(result.score.earned) +
                " / " +
                number.format(result.score.maximum),
            ),
          );
        if (result.assisted || row.hint || row.explanationViewed)
          item.append(element("p", t("pgAssisted")));
        if (row.review) item.append(element("p", review.rvObjective));
        controls.append(
          button(review.rvManual, () => {
            void save(status, labels, (db) => db.review.manual(row.id)).catch(
              () => undefined,
            );
          }),
        );
        const details = element("details");
        details.append(
          element("summary", t("pgUpdates")),
          element("p", t("pgAnswer")),
          element(
            "p",
            row.response
              ? JSON.stringify(
                  row.response.kind === "text"
                    ? row.response.value
                    : row.response.kind === "choice"
                      ? row.response.ids
                      : row.response.values,
                )
              : "—",
          ),
        );
        details.addEventListener("toggle", () => {
          if (!details.open || details.dataset.loaded) return;
          details.dataset.loaded = "true";
          void engine
            .query({
              kind: "evaluation",
              session: row.sessionId,
              limit: 100,
              filter: (event) =>
                event.kind === "evaluation" && event.attempt === row.id,
            })
            .then(({ records }) => {
              for (const event of records)
                if (event.kind === "evaluation") {
                  const grade = event.result;
                  const heading = stateLabels[grade.status];
                  details.append(
                    element(
                      "p",
                      date.format(event.at) +
                        " · " +
                        (heading
                          ? t(heading)
                          : localizedEvaluation(grade.status)) +
                        (grade.score
                          ? " · " +
                            number.format(grade.score.earned) +
                            " / " +
                            number.format(grade.score.maximum)
                          : "") +
                        (grade.policy
                          ? " · " +
                            t("pgRevision") +
                            " " +
                            number.format(grade.policy.revision)
                          : ""),
                    ),
                  );
                }
            })
            .catch(() => notice(status, labels, "pgFailure"));
        });
        item.append(details);
      }
      if (row.kind === "note" || row.kind === "bookmark") {
        const target = element("a", review.rvNewCard);
        target.href =
          href("/my-learning/review/cards/") +
          "?source=" +
          encodeURIComponent(row.id);
        controls.append(target);
      }
      if (
        personal &&
        (row.kind === "note" || row.kind === "goal" || row.kind === "bookmark")
      )
        controls.append(button(t("pgEdit"), () => edit(row)));
      if (page === "history" || page === "grades" || personal)
        controls.append(
          button(t("pgDelete"), () => {
            if (globalThis.confirm(t("pgConfirm") + "\n" + recordName(row)))
              void save(status, labels, (db) =>
                db.remove({ id: row.id, expected: row.revision }),
              )
                .then(() => draw())
                .catch(() => undefined);
          }),
        );
      rowsList.append(item);
    }
    return rowsList;
  }
  function localizedEvaluation(state: string) {
    return t(evaluationLabels[state] ?? "pgUnscored");
  }
  async function draw() {
    const ticket = ++serial;
    try {
      const section = element("div");
      if (page === "overview") {
        const [all, readings, attempts, goals, bookmarks, notes, drafts] =
          await Promise.all([
            engine.daily(),
            engine.query({ kind: "reading", limit: 4 }),
            engine.query({ kind: "attempt", limit: 3 }),
            engine.query({ kind: "goal", limit: 3 }),
            engine.query({ kind: "bookmark", limit: 3 }),
            engine.query({ kind: "note", limit: 3 }),
            engine.query({
              kind: "draft",
              limit: 3,
              filter: (row) => row.kind === "draft" && row.active,
            }),
          ]);
        const day = totals(all.filter((item) => item.day === today));
        const days = streak(all, today);
        section.append(
          metrics([
            ["pgActiveMinutes", day.milliseconds / 60000],
            ["pgAttempts", day.attempts],
            ["pgCompleted", day.completed],
            ["pgTotalDays", days.days],
            ["pgStreak", days.current],
            ["pgLongest", days.longest],
          ]),
        );
        for (const [title, records, destination] of [
          ["pgResume", [...readings.records, ...drafts.records], "resume"],
          ["pgGrades", attempts.records, "grades"],
          ["pgGoals", goals.records, "goals"],
          ["pgBookmarks", bookmarks.records, "bookmarks"],
          ["pgNotes", notes.records, "notes"],
        ] as const) {
          const block = head(t(title));
          block.append(
            list([...records]),
            link(managedPath(destination), t(title)),
          );
          section.append(block);
        }
        const history = head(t("pgRecent"));
        history.append(
          list(
            (
              await engine.query({
                kind: "event",
                limit: 5,
                filter: (row) =>
                  row.kind === "event" && row.action !== "active-time",
              })
            ).records,
          ),
        );
        section.append(history);
        const week = all.filter(
          (item) => item.day >= dayShift(today, -6) && item.day <= today,
        );
        const chart = head(t("pgWeekTime"));
        for (let offset = -6; offset <= 0; offset++) {
          const date = dayShift(today, offset);
          const minutes =
            (week.find(({ day }) => day === date)?.counts.milliseconds ?? 0) /
            60000;
          const line = element(
            "p",
            describeDay(date) + " · " + number.format(minutes),
          );
          line.className = "pg-week-bar";
          const bar = element("meter");
          bar.min = 0;
          bar.max = Math.max(
            1,
            ...week.map(({ counts }) => counts.milliseconds / 60000),
          );
          bar.value = minutes;
          bar.setAttribute(
            "aria-label",
            describeDay(date) + " · " + t("pgActiveMinutes"),
          );
          line.append(bar);
          chart.append(line);
        }
        section.append(chart, table(week), element("p", t("pgDayHelp")));
      } else if (page === "resume") {
        const [readings, drafts] = await Promise.all([
          engine.query({ kind: "reading", limit: 40 }),
          engine.query({
            kind: "draft",
            limit: 40,
            filter: (row) => row.kind === "draft" && row.active,
          }),
        ]);
        section.append(list([...drafts.records, ...readings.records]));
      } else if (page === "statistics") {
        const { scope, from, to } = formQuery();
        const [days, details] = await Promise.all([
          engine.daily(scope, from, to),
          attemptDetails(engine, { scope, from, to }),
        ]);
        const all = totals(days);
        const valid = all.correct + all.incorrect + all.partial;
        section.append(
          metrics([
            ["pgActiveMinutes", all.milliseconds / 60000],
            ["pgSessions", all.sessions],
            ["pgCompleted", all.completed],
            ["pgAttempts", all.attempts],
            ["pgIndependent", details.independent],
            ["pgGenerated", all.generated],
            ["pgCorrect", all.correct],
            ["pgIncorrect", all.incorrect],
            ["pgPartial", all.partial],
            ["pgUnscored", all.unscored],
            ["pgAssisted", all.assisted],
            ["pgAccuracy", valid ? percent.format(all.correct / valid) : "—"],
            [
              "pgWeighted",
              all.maximum ? percent.format(all.earned / all.maximum) : "—",
            ],
            [
              "pgMean",
              all.scored ? percent.format(all.ratio / all.scored) : "—",
            ],
            [
              "pgBest",
              details.best === undefined ? "—" : percent.format(details.best),
            ],
          ]),
        );
        section.append(table(days.slice(-31)));
      } else if (page === "calendar") {
        const month = monthControl.value || today.slice(0, 7);
        const from = month + "-01";
        const after = new Date(from + "T00:00:00Z");
        after.setUTCMonth(after.getUTCMonth() + 1);
        const last = dayShift(after.toISOString().slice(0, 10), -1);
        const [data, all] = await Promise.all([
          engine.daily("", from, last),
          engine.daily(),
        ]);
        const streaks = streak(all, today);
        section.append(
          metrics([
            ["pgTotalDays", streaks.days],
            ["pgStreak", streaks.current],
            ["pgLongest", streaks.longest],
          ]),
        );
        const days = element("ol");
        days.className = "pg-calendar";
        days.setAttribute("role", "list");
        const dailyDetails = element("div");
        function displayDay(day: string) {
          selectedDay = day;
          const entries = data.filter((row) => row.day === day);
          dailyDetails.replaceChildren(
            element("h2", describeDay(day)),
            metrics([
              [
                "pgActiveMinutes",
                (entries[0]?.counts.milliseconds ?? 0) / 60000,
              ],
              ["pgAttempts", entries[0]?.counts.attempts ?? 0],
              ["pgCompleted", entries[0]?.counts.completed ?? 0],
            ]),
          );
          for (const choice of days.querySelectorAll("button"))
            choice.setAttribute(
              "aria-pressed",
              String(choice.dataset.day === day),
            );
        }
        for (let i = 0; i < new Date(from + "T00:00:00Z").getUTCDay(); i++) {
          const empty = element("li");
          empty.hidden = false;
          empty.setAttribute("aria-hidden", "true");
          days.append(empty);
        }
        for (let day = from; day <= last; day = dayShift(day, 1)) {
          const date = day;
          const item = element("li");
          const choice = button(number.format(Number(day.slice(-2))), () =>
            displayDay(date),
          );
          choice.dataset.day = day;
          if (
            data.some(
              ({ day: value, counts }) =>
                value === day &&
                (counts.milliseconds || counts.attempts || counts.completed),
            )
          )
            choice.dataset.studyDay = "";
          choice.setAttribute("aria-label", describeDay(day));
          item.append(choice);
          days.append(item);
        }
        displayDay(
          selectedDay < from || selectedDay > last ? from : selectedDay,
        );
        section.append(
          days,
          dailyDetails,
          table(data),
          element("p", t("pgDayHelp")),
        );
      } else if (sectionKinds[page]) {
        const found = await engine.query({
          ...formQuery(),
          kind: sectionKinds[page],
          limit: 25,
          after: cursor,
        });
        if (ticket !== serial) return;
        next = found.next;
        pager.hidden = !next && !cursor;
        pick<HTMLButtonElement>("[data-pg-next]").disabled = !next;
        if (page === "grades") section.append(element("p", t("pgLocalScores")));
        section.append(list(found.records));
      }
      if (ticket === serial) view.replaceChildren(section);
    } catch {
      notice(status, labels, "pgFailure");
    }
  }

  function edit(row: Row) {
    if (row.kind !== "note" && row.kind !== "bookmark" && row.kind !== "goal")
      return;
    if (dirty && !globalThis.confirm(t("pgConfirm"))) return;
    editing = row;
    editId = row.id;
    dirty = false;
    const input = (name: string) =>
      personal.elements.namedItem(name) as
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
    for (const [name, value] of Object.entries({
      title: row.title,
      content: row.content?.id,
      revision: row.content?.revision ?? 1,
      discipline: row.context.discipline,
      course: row.context.course?.id,
      unit: row.context.unit?.id,
      exam: row.context.exam?.id,
      level: row.context.level,
      tags:
        row.kind === "note" || row.kind === "bookmark"
          ? row.tags.join(", ")
          : undefined,
      body: row.kind === "note" ? row.body : undefined,
      folder: row.kind === "bookmark" ? row.folder : undefined,
      metric: row.kind === "goal" ? row.metric : undefined,
      period: row.kind === "goal" ? row.period : undefined,
      from: row.kind === "goal" ? row.from : undefined,
      to: row.kind === "goal" ? row.to : undefined,
      target: row.kind === "goal" ? row.target : undefined,
    })) {
      const control = input(name);
      if (control) control.value = String(value ?? "");
    }
    if (row.kind === "goal")
      for (const name of ["active", "checked"] as const)
        (input(name) as HTMLInputElement).checked = row[name];
    const editor = pick<HTMLDetailsElement>("[data-pg-editor]");
    editor.open = true;
    input("title")?.focus();
  }
  function savePersonal() {
    if (!personal?.checkValidity()) return;
    const data = new FormData(personal);
    const get = (name: string) => String(data.get(name) ?? "").trim();
    const kind = sectionKinds[page];
    const known = editing;
    const recordId = editId;
    const belongs = (
      id: string,
      existing?: { id: string; revision: number },
    ) =>
      id
        ? contentKey.parse(id === existing?.id ? existing : { id, revision: 1 })
        : undefined;
    const work = writes.then(async () => {
      const old =
        editing?.id === recordId
          ? editing
          : known?.id === recordId
            ? known
            : undefined;
      const at = stamp({
        ...old?.context,
        discipline: get("discipline") || undefined,
        course: belongs(get("course"), old?.context.course),
        unit: belongs(get("unit"), old?.context.unit),
        exam: belongs(get("exam"), old?.context.exam),
        level: get("level") ? Number(get("level")) : old?.context.level,
      });
      const content = get("content")
        ? contentKey.parse({
            id: get("content"),
            revision: Number(get("revision")),
          })
        : undefined;
      const common = {
        ...at,
        id: recordId,
        title: get("title"),
        content,
        tags: get("tags")
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
      };
      const candidate =
        kind === "goal"
          ? {
              ...at,
              id: common.id,
              title: common.title,
              kind: "goal" as const,
              metric: get("metric") as RecordOf<"goal">["metric"],
              period: get("period") as RecordOf<"goal">["period"],
              from: get("from") || today,
              to: get("to") || today,
              target: Number(get("target")),
              active: data.has("active"),
              checked: data.has("checked"),
            }
          : kind === "bookmark"
            ? {
                ...common,
                kind: "bookmark" as const,
                content: content ?? old?.content ?? contentKey.parse(undefined),
                folder: get("folder") || undefined,
                position: old?.kind === "bookmark" ? old.position : undefined,
              }
            : {
                ...common,
                kind: "note" as const,
                body: String(data.get("body") ?? ""),
                created: old?.kind === "note" ? old.created : at.at,
              };
      const saved = await save(status, labels, (db) =>
        db.personal(candidate, old?.revision ?? 0),
      );
      if (editId === recordId) {
        editing = saved;
        dirty = false;
      }
      await draw();
    });
    writes = work.catch(() => {
      if (status.textContent !== t("pgConflict"))
        notice(status, labels, "pgFailure");
    });
  }
  if (personal) {
    personal.addEventListener("submit", (event) => {
      event.preventDefault();
      globalThis.clearTimeout(noteTimer);
      savePersonal();
    });
    personal.addEventListener("reset", () => {
      globalThis.clearTimeout(noteTimer);
      editing = undefined;
      editId = crypto.randomUUID();
      dirty = false;
    });
    personal.addEventListener("input", () => {
      dirty = true;
      if (page === "notes") {
        globalThis.clearTimeout(noteTimer);
        noteTimer = globalThis.setTimeout(savePersonal, 350);
      }
    });
    const datalist = pick("[data-pg-disciplines]");
    for (const [id, name] of names) datalist.append(new Option(name, id));
  }
  if (filter) {
    filter.addEventListener("submit", (event) => {
      event.preventDefault();
      cursor = undefined;
      void draw();
    });
    const facet = filter.elements.namedItem("field") as HTMLSelectElement;
    const options = pick("[data-pg-facets]");
    facet.addEventListener("change", () => {
      options.replaceChildren();
      if (facet.value === "discipline")
        for (const [id, name] of names) options.append(new Option(name, id));
      if (facet.value === "status")
        for (const status of Object.keys(stateLabels))
          options.append(new Option(t(stateLabels[status]!), status));
      if (facet.value === "level")
        for (let i = 0; i < 10; i++)
          options.append(new Option(number.format(i), String(i)));
    });
  }
  root.querySelector("[data-pg-first]")?.addEventListener("click", () => {
    cursor = undefined;
    void draw();
  });
  root.querySelector("[data-pg-next]")?.addEventListener("click", () => {
    if (next) {
      cursor = next;
      void draw();
    }
  });
  monthControl?.addEventListener("change", () => void draw());
  document.addEventListener(studyChanged, () => {
    if (!dirty) void draw();
  });
  globalThis.addEventListener("focus", () => {
    if (!dirty) void draw();
  });
  if (page === "data") {
    let preview: Awaited<ReturnType<typeof inspectBackup>> | undefined;
    let abort: AbortController | undefined;
    const file = pick<HTMLInputElement>("[data-pg-file]");
    const output = pick("[data-pg-preview-info]");
    const options = pick("[data-pg-import-options]");
    const cancel = pick<HTMLButtonElement>("[data-pg-cancel]");
    const resetPreview = () => {
      abort?.abort();
      preview = undefined;
      output.textContent = "";
      options.hidden = true;
      cancel.hidden = true;
    };
    file.addEventListener("change", resetPreview);
    cancel.addEventListener("click", resetPreview);
    pick("[data-pg-preview]").addEventListener("click", () => {
      resetPreview();
      const selected = file.files?.[0];
      if (!selected) return;
      const controller = new AbortController();
      abort = controller;
      cancel.hidden = false;
      void inspectBackup(selected, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          preview = result;
          const captions: Partial<Record<Kind, ProgressKey>> = {
            event: "pgHistory",
            reading: "pgResume",
            session: "pgSessions",
            attempt: "pgAttempts",
            evaluation: "pgGrades",
            draft: "pgDraft",
            note: "pgNotes",
            bookmark: "pgBookmarks",
            goal: "pgGoals",
          };
          output.textContent =
            t("pgPreviewCount") +
            " · " +
            number.format(result.header.rowCount) +
            " · " +
            observed.format(new Date(result.header.exportedAt)) +
            Object.entries(result.counts)
              .map(([kind, count]) =>
                captions[kind as Kind]
                  ? " · " +
                    t(captions[kind as Kind]!) +
                    " " +
                    number.format(count)
                  : kind.startsWith("review-")
                    ? " · " + review.rvCenter + " " + number.format(count)
                    : "",
              )
              .join("");
          options.hidden = false;
        })
        .catch(() => {
          if (!controller.signal.aborted) notice(status, labels, "pgBadBackup");
        });
    });
    async function restore(replace: boolean) {
      if (
        !preview ||
        (replace && !globalThis.confirm(t("pgReplace") + "\n" + t("pgConfirm")))
      )
        return;
      const checked = preview;
      const signal = abort?.signal;
      try {
        const result = await save(status, labels, (db) =>
          db.importRows(checked.records, replace, signal),
        );
        output.textContent =
          t("pgImportAdded") +
          " · " +
          number.format(result.inserted) +
          " · " +
          t("pgImportSkipped") +
          " · " +
          number.format(result.skipped);
      } catch {
        if (status.textContent !== t("pgConflict"))
          notice(status, labels, "pgBadBackup");
      }
    }
    pick("[data-pg-merge]").addEventListener(
      "click",
      () => void restore(false),
    );
    pick("[data-pg-replace]").addEventListener(
      "click",
      () => void restore(true),
    );
    pick("[data-pg-export]").addEventListener("click", () => {
      const selection =
        exportTypes[pick<HTMLSelectElement>("[data-pg-export-scope]").value];
      void exportBackup(engine, selection && new Set(selection))
        .then((data) =>
          download(
            data,
            "application/x-ndjson",
            "learning-" + today + ".jsonl",
          ),
        )
        .catch(() => notice(status, labels, "pgFailure"));
    });
    pick("[data-pg-csv]").addEventListener("click", () => {
      try {
        const { scope, from, to } = formQuery();
        void engine.daily(scope, from, to).then((data) =>
          download(
            statisticsCsv(
              data,
              [
                "pgDay",
                "pgActiveMinutes",
                "pgAttempts",
                "pgCompleted",
                "pgCorrect",
                "pgPartial",
                "pgUnscored",
              ].map((name) => t(name as ProgressKey)),
            ),
            "text/csv",
            "learning-statistics-" + today + ".csv",
          ),
        );
      } catch {
        notice(status, labels, "pgFailure");
      }
    });
    pick("[data-pg-reset]").addEventListener("click", () => {
      if (!globalThis.confirm(t("pgErase") + "\n" + t("pgConfirm"))) return;
      void save(status, labels, (db) => db.reset())
        .then(() => {
          resetPreview();
          file.value = "";
          if (pick<HTMLInputElement>("[data-pg-reset-settings]").checked) {
            for (const store of [
              globalThis.localStorage,
              globalThis.sessionStorage,
            ])
              for (const key of [storageKey, themeStorageKey])
                store.removeItem(key);
          }
          notice(status, labels, "pgDeleted");
        })
        .catch(() => notice(status, labels, "pgFailure"));
    });
    pick("[data-pg-delete-scope]").addEventListener("click", () => {
      const criteria = formQuery();
      const from = criteria.from === "0000-01-01" ? undefined : criteria.from;
      const to = criteria.to === "9999-12-31" ? undefined : criteria.to;
      if (!criteria.scope && !from && !to) {
        notice(status, labels, "pgNoResults");
        return;
      }
      if (globalThis.confirm(t("pgEraseScope") + "\n" + t("pgConfirm")))
        void save(status, labels, (db) =>
          db.remove({ scope: criteria.scope, from, to }),
        ).catch(() => undefined);
    });
  }
  if (!progressPages[page]) throw new Error("Unknown study area");
  await draw();
}

for (const root of document.querySelectorAll<HTMLElement>(
  "[data-progress-dashboard]",
))
  void init(root).catch(() => {
    const status = root.querySelector<HTMLElement>("[data-pg-status]")!;
    status.hidden = false;
    notice(status, JSON.parse(root.dataset.progressLabels!), "pgFailure");
  });
