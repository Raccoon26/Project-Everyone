import {
  schedule,
  milestones,
  shift,
  type Candidate,
  type Assigned,
} from "../../../../packages/planning-engine/src/calendar.ts";
import {
  availability,
  goalTypes,
  levelNumber,
} from "../../../../packages/progress-engine/src/planning-model.ts";
import type { Row } from "../../../../packages/progress-engine/src/model.ts";
import { progressPath } from "../../../../packages/progress-engine/src/progress.ts";
import type { OrderKey } from "../../../../packages/progress-engine/src/store.ts";
import type {
  Plan,
  Task,
  TaskInput,
} from "../../../../packages/progress-engine/src/planning.ts";
import {
  identity,
  type ContentKey,
} from "../../../../packages/content-schema/src/model.ts";
import { planMaterials } from "./plan-materials.ts";
import {
  box,
  contextFrom,
  control,
  el,
  field,
  get,
  link,
  table,
  type StudyUI,
} from "./planning-ui.ts";

const row = (value: Task): TaskInput => ({
  title: value.title,
  source: value.source,
  activity: value.activity,
  scheduled: value.scheduled,
  minutes: value.minutes,
  priority: value.priority,
  prerequisites: value.prerequisites,
  locked: value.locked,
  content: value.content,
  pending: value.pending,
  sequence: value.sequence,
});
const isTask = (task: Row): task is Task => task.kind === "study-task";

export async function plans(ui: StudyUI, page: string) {
  const { root, pick, output, labels, engine, msg, path, fail } = ui;
  const form = pick<HTMLFormElement>("[data-pl-plan]");
  const taskForm = pick<HTMLFormElement>("[data-pl-task]");
  const placeholder = pick<HTMLElement>("[data-pl-preview]");
  const commands = pick<HTMLElement>("[data-pl-commands]");
  const period = pick<HTMLSelectElement>("[data-pl-period]");
  const dayField = pick<HTMLInputElement>("[data-pl-date]");
  let current: Plan | undefined;
  let selected = ui.url.searchParams.get("plan");
  let taskEdit: Task | undefined;
  let pending = false;
  const local = ui.today();
  const materials = planMaterials(root, local);
  let materialPages = 1;
  if (dayField) dayField.value = local;
  function taskFormValues(old?: Task) {
    if (!taskForm) return;
    taskEdit = old;
    taskForm.reset();
    field(taskForm, "day", old?.scheduled ?? local);
    field(taskForm, "title", old?.title);
    field(taskForm, "minutes", old?.minutes ?? 25);
    if (old) field(taskForm, "activity", old.activity);
    taskForm.querySelector<HTMLInputElement>("[name=locked]")!.checked =
      old?.locked ?? false;
  }
  function defaults() {
    if (!form) return;
    field(form, "start", local);
    field(form, "target", shift(local, 30));
  }
  function editionDefaults() {
    if (
      !form ||
      selected ||
      !["curriculum", "exam"].some((key) => ui.url.searchParams.has(key))
    )
      return;
    for (const key of [
      "title",
      "country",
      "subdivision",
      "curriculum",
      "exam",
      "year",
    ])
      field(form, key, ui.url.searchParams.get(key)?.slice(0, 160));
    field(form, "goal", "curriculum");
  }
  function fill(plan: Plan) {
    if (!form) return;
    const pinpoint = (key: ContentKey | undefined) =>
      key ? key.id + "@" + key.revision : undefined;
    for (const [key, value] of Object.entries({
      title: plan.title,
      goal: plan.goalType,
      goalDescription: plan.goal,
      discipline: plan.context.discipline,
      course: pinpoint(plan.context.course),
      unit: pinpoint(plan.context.unit),
      curriculum: pinpoint(plan.context.curriculum),
      exam: pinpoint(plan.context.exam),
      country: plan.context.country,
      subdivision: plan.context.subdivision,
      year: plan.context.year,
      current: plan.currentLevel,
      targetLevel: plan.targetLevel,
      importance: plan.importance,
      start: plan.calendar.start,
      target: plan.calendar.target,
      daily: plan.calendar.dailyMaximum,
      weekly: plan.calendar.weeklyMaximum,
      rest: plan.calendar.rest,
      window: plan.calendar.window,
      exceptions: plan.calendar.exceptions
        .map((item) => item.day + "=" + item.minutes)
        .join("\n"),
    }))
      field(form, key, value);
    plan.calendar.weekday.forEach((value, index) =>
      field(form, "day" + index, value),
    );
  }
  async function work(fn: () => Promise<unknown>) {
    if (pending) return;
    pending = true;
    try {
      await ui.save(fn);
      await draw();
    } catch (error) {
      fail(error);
    } finally {
      pending = false;
    }
  }
  async function tasks(id: string) {
    const records: Task[] = [];
    let after: OrderKey | undefined;
    do {
      const next = await engine.planning.tasks(id, after);
      records.push(...next.records.filter(isTask));
      after = next.next;
    } while (after && records.length < 1000);
    return records;
  }
  async function preview() {
    const active = current;
    if (!active || !placeholder) return;
    placeholder.hidden = false;
    placeholder.replaceChildren(el("h2", msg("plPreview")));
    const items = await tasks(active.id);
    const scope = active.context.discipline
      ? "discipline=" + active.context.discipline
      : undefined;
    const [{ records: read }, { records: diagnostics }, { records: attempts }] =
      await Promise.all([
        engine.query({ kind: "reading", scope, limit: 250 }),
        engine.query({ kind: "exam-result", scope, limit: 20 }),
        engine.query({ kind: "attempt", scope, limit: 250 }),
      ]);
    const completed = new Set(
      read.flatMap((row) =>
        row.kind === "reading" && row.completed === row.content.revision
          ? [row.content.id]
          : [],
      ),
    );
    const result = diagnostics.find(
      (row) =>
        row.kind === "exam-result" &&
        row.context.country === active.context.country &&
        active.diagnostics.includes(row.sessionId),
    );
    const gaps = new Map<string, number>();
    for (const item of attempts)
      if (
        item.kind === "attempt" &&
        item.context.unit &&
        item.context.country === active.context.country &&
        ["INCORRECT", "PARTIALLY_CORRECT"].includes(item.result.status)
      )
        gaps.set(
          item.context.unit.id,
          Math.min(4, (gaps.get(item.context.unit.id) ?? 0) + 1),
        );
    const from = new Map<string, TaskInput>();
    const candidates: Candidate[] = [];
    const existingSource = new Map(
      items.flatMap((task) =>
        task.content ? [[identity(task.content), task.source] as const] : [],
      ),
    );
    const taskSource = (key: ContentKey) =>
      existingSource.get(identity(key)) ?? key.id;
    for (const old of items) {
      from.set(old.source, row(old));
      candidates.push({
        key: old.source,
        minutes: old.minutes,
        priority: old.priority,
        dependencies: old.prerequisites.map(taskSource),
        available:
          !old.content ||
          Boolean(await materials.node(old.content, active.context)),
      });
    }
    const { found, partial } = await materials.units(
      active.context,
      materialPages,
    );
    if (partial)
      placeholder.append(
        el("p", root.dataset.partialLabel),
        control(root.dataset.moreLabel!, () => {
          materialPages++;
          return preview().catch(fail);
        }),
      );
    for (const { item, prerequisites } of found) {
      if (from.has(taskSource(item))) continue;
      if (completed.has(item.id) && !gaps.has(item.id)) continue;
      const dependencies = prerequisites.filter(({ id }) => !completed.has(id));
      const priority = active.importance + 2 + (gaps.get(item.id) ?? 0);
      const minutes =
        result?.kind === "exam-result" && result.recommended === "introductory"
          ? 30
          : 25;
      candidates.push({
        key: item.id,
        minutes,
        priority,
        dependencies: dependencies.map(taskSource),
        available: true,
      });
      from.set(item.id, {
        title: item.title,
        source: item.id,
        activity: "read",
        scheduled: local,
        minutes,
        priority,
        prerequisites: dependencies,
        locked: false,
        content: { id: item.id, revision: item.revision },
      });
    }
    for (const kind of ["review-card", "review-item"] as const) {
      const due = await engine.query({
        kind,
        due: { through: Date.now() },
        limit: 5,
        ascending: true,
        scope: active.context.discipline
          ? "discipline=" + active.context.discipline
          : undefined,
      });
      if (!due.records.length) continue;
      const source = kind + ":" + local;
      if (from.has(source)) continue;
      const title =
        kind === "review-card" ? msg("plReviews") : labels.pgDueReview;
      from.set(source, {
        title,
        source,
        activity: kind === "review-card" ? "card" : "mistake",
        scheduled: local,
        minutes: 15,
        priority: 7,
        prerequisites: [],
        locked: false,
      });
      candidates.push({
        key: source,
        minutes: 15,
        priority: 7,
        dependencies: [],
        available: true,
      });
    }
    const existing: Assigned[] = items.map((item) => ({
      key: item.source,
      minutes: item.minutes,
      day: item.scheduled,
      priority: item.priority,
      dependencies: [],
      available: true,
      fixed: item.locked,
      complete: Boolean(item.completion),
    }));
    const scheduled = schedule(active.calendar, candidates, existing, local);
    const names = (key: string) => from.get(key)?.title ?? key;
    const changes = scheduled.tasks.flatMap(
      ({ key, day, fixed, complete }, sequence) =>
        fixed || complete
          ? []
          : [{ ...from.get(key)!, scheduled: day, pending: false, sequence }],
    );
    const deferred = scheduled.unassigned
      .map(({ key }) => key)
      .filter((key) =>
        items.some((item) => item.source === key && !item.pending),
      );
    placeholder.append(
      el("p", msg("plForecast")),
      table(
        msg("plPending"),
        [msg("plName"), labels.pgFrom, labels.pgTo, msg("plMinutes")],
        scheduled.tasks.map((item) => [
          names(item.key),
          items.find((row) => row.source === item.key)?.scheduled ?? "—",
          item.day,
          item.minutes,
        ]),
      ),
    );
    for (const item of scheduled.unassigned)
      placeholder.append(
        el(
          "p",
          names(item.key) +
            " · " +
            msg(
              item.reason === "availability"
                ? "plNoContent"
                : item.reason === "capacity"
                  ? "plCapacity"
                  : "plPrerequisite",
            ),
        ),
      );
    if (!scheduled.tasks.length && !scheduled.unassigned.length)
      placeholder.append(el("p", msg("plNoContent")));
    if (scheduled.overload.length)
      placeholder.append(
        el("p", msg("plCapacity") + " · " + scheduled.overload.join(", ")),
      );
    if (changes.length || deferred.length)
      placeholder.append(
        control(
          msg("plApply"),
          () =>
            work(async () => {
              await engine.planning.schedule(
                active.id,
                active.revision,
                changes,
                deferred,
              );
              placeholder.hidden = true;
            }),
          true,
        ),
      );
  }
  async function draw() {
    const list = (
      await engine.query({ kind: "study-plan", limit: 50 })
    ).records.filter((row): row is Plan => row.kind === "study-plan");
    current =
      list.find((row) => row.id === selected) ??
      (page === "home" ? undefined : list[0]);
    if (taskForm) taskForm.hidden = !current;
    commands?.replaceChildren(
      ...(current
        ? [control(msg("plPreview"), () => preview().catch(fail))]
        : []),
    );
    output.replaceChildren();
    if (list.length)
      output.append(
        box(
          ...list.map((item) =>
            link(
              item.title,
              path(page === "home" ? "" : page + "/") +
                "?plan=" +
                encodeURIComponent(item.id),
            ),
          ),
        ),
      );
    if (!current) {
      output.append(el("p", msg("plMissingPlan")));
      return;
    }
    const active = current;
    const all = await tasks(active.id);
    const summary = table(
      msg("plMilestones"),
      ["LEVEL", msg("plTarget")],
      milestones(
        active.calendar.start,
        active.calendar.target,
        active.currentLevel,
        active.targetLevel,
      ).map((stage) => [stage.level, stage.day]),
    );
    const range = dayField?.value || local;
    const days =
      page === "calendar"
        ? Number(period?.value ?? 7)
        : page === "today"
          ? 2
          : 31;
    const end = shift(range, days - 1);
    const actual = await engine.daily(
      active.context.discipline
        ? "discipline=" + active.context.discipline
        : "",
      range,
      end,
    );
    const due = await engine.review.count(
      Date.now(),
      active.context.discipline
        ? "discipline=" + active.context.discipline
        : undefined,
    );
    output.append(
      el("h2", active.title),
      ...(active.goal ? [el("p", active.goal)] : []),
      box(
        link(msg("plToday"), path("today/") + "?plan=" + active.id),
        link(msg("plCalendar"), path("calendar/") + "?plan=" + active.id),
      ),
      el("p", msg("plReviews") + " · " + due),
    );
    if (page === "home") output.append(summary);
    if (page === "calendar") {
      const dates = new Intl.DateTimeFormat(ui.locale, {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      });
      const list = el("ol");
      list.className = "pl-calendar";
      list.setAttribute("aria-label", msg("plCalendar"));
      for (let offset = 0; offset < days; offset++) {
        const date = shift(range, offset);
        const day = el("li"),
          heading = el("time", dates.format(new Date(date + "T00:00:00Z")));
        heading.dateTime = date;
        if (date === local) heading.setAttribute("aria-current", "date");
        const scheduled = all.filter(
          (task) => !task.pending && task.scheduled === date,
        );
        day.append(
          heading,
          el(
            "p",
            scheduled.length
              ? scheduled.length +
                  " · " +
                  scheduled.reduce((total, task) => total + task.minutes, 0) +
                  " " +
                  msg("plMinutes")
              : "—",
          ),
        );
        list.append(day);
      }
      output.append(list);
    }
    if (page !== "home")
      output.append(
        table(
          msg("plRecorded"),
          [labels.pgDay, labels.pgDone, msg("plMinutes")],
          actual.map((day) => [
            day.day,
            day.counts.completed,
            Math.round(day.counts.milliseconds / 60000),
          ]),
        ),
      );
    for (const task of (page === "home"
      ? all
      : all.filter(
          (item) =>
            !item.pending && item.scheduled >= range && item.scheduled <= end,
        )
    ).sort(
      (a, b) =>
        a.scheduled.localeCompare(b.scheduled) ||
        (a.sequence ?? 0) - (b.sequence ?? 0),
    )) {
      const section = el("article");
      section.className = "pl-row";
      section.append(
        el("h3", task.title),
        el(
          "p",
          (task.pending ? msg("plCapacity") : task.scheduled) +
            " · " +
            task.minutes +
            " " +
            msg("plMinutes") +
            " · " +
            (task.completion
              ? msg("plCompleted")
              : task.locked
                ? msg("plLock")
                : msg("plPending")),
        ),
      );
      if (task.content?.id.startsWith("experiment:")) {
        const path = progressPath(task.content);
        if (path) section.append(link(labels.pgLearning, ui.prefix + path));
      } else if (task.content) {
        const material = await materials.node(task.content, active.context);
        if (material?.href)
          section.append(link(labels.pgLearning, ui.prefix + material.href));
        else section.append(el("p", msg("plNoContent")));
      } else if (task.activity === "card" || task.activity === "mistake")
        section.append(
          link(msg("plReviews"), ui.prefix + "/my-learning/review/"),
        );
      if (!task.completion)
        section.append(
          box(
            control(msg("plDone"), () =>
              work(() =>
                engine.planning.task(
                  active.id,
                  row(task),
                  task.revision,
                  task.id,
                  true,
                ),
              ),
            ),
            control(msg("plLock"), () =>
              work(() =>
                engine.planning.task(
                  active.id,
                  { ...row(task), locked: !task.locked },
                  task.revision,
                  task.id,
                ),
              ),
            ),
            ...(taskForm
              ? [
                  control(labels.pgEdit, () => {
                    taskFormValues(task);
                    taskForm.querySelector("input")?.focus();
                  }),
                ]
              : []),
          ),
        );
      output.append(section);
    }
    if (!all.length) output.append(el("p", labels.pgEmpty));
    if (form)
      output.append(
        control(labels.pgDelete, () => {
          if (confirm(labels.pgConfirm))
            return work(async () => {
              await engine.remove({ id: active.id, expected: active.revision });
              selected = null;
              form.reset();
            });
        }),
      );
  }
  defaults();
  editionDefaults();
  taskFormValues();
  if (form) {
    if (selected) {
      const row = await engine.get(selected);
      if (row?.kind === "study-plan") fill(row);
    }
    form.addEventListener("reset", () => {
      selected = null;
      current = undefined;
      if (placeholder) placeholder.hidden = true;
      globalThis.queueMicrotask(() => {
        defaults();
        void draw().catch(fail);
      });
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const data = new FormData(form);
      void work(async () => {
        const context = contextFrom(data);
        const calendar = availability.parse({
          start: get(data, "start"),
          target: get(data, "target"),
          weekday: Array.from({ length: 7 }, (_, i) =>
            Number(get(data, "day" + i)),
          ),
          dailyMaximum: Number(get(data, "daily")),
          weeklyMaximum: Number(get(data, "weekly")),
          rest: Number(get(data, "rest")),
          window: get(data, "window"),
          exceptions: get(data, "exceptions")
            .split(/\r?\n/u)
            .filter(Boolean)
            .map((line) => {
              const [day, minutes] = line.trim().split("=");
              return { day, minutes: Number(minutes) };
            }),
        });
        const outcomes = (
          await engine.query({
            kind: "exam-result",
            scope: context.discipline
              ? "discipline=" + context.discipline
              : undefined,
            limit: 15,
          })
        ).records;
        const sessions = await Promise.all(
          outcomes.map((row) =>
            row.sessionId ? engine.get("exam:" + row.sessionId) : undefined,
          ),
        );
        const diagnostic = sessions.flatMap((row) =>
          row?.kind === "exam-session" &&
          row.blueprint.purpose === "diagnostic" &&
          row.context.country === context.country
            ? [row.sessionId]
            : [],
        );
        const next = await engine.planning.plan(
          {
            title: get(data, "title"),
            goalType: get(data, "goal") as (typeof goalTypes)[number],
            goal: get(data, "goalDescription") || undefined,
            context,
            currentLevel: levelNumber.parse(Number(get(data, "current"))),
            targetLevel: levelNumber.parse(Number(get(data, "targetLevel"))),
            importance: Number(get(data, "importance")),
            calendar,
            release: root.dataset.release,
            diagnostics: diagnostic,
          },
          current?.id,
          current?.revision,
        );
        selected = next.id;
        history.replaceState(null, "", path() + "?plan=" + next.id);
        if (placeholder) placeholder.hidden = true;
      });
    });
  }
  taskForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!current) return;
    const parent = current;
    const old = taskEdit;
    const data = new FormData(taskForm);
    void work(async () => {
      const title = get(data, "title");
      await engine.planning.task(
        parent.id,
        {
          source: old?.source ?? crypto.randomUUID(),
          title,
          activity: get(data, "activity") as Task["activity"],
          scheduled: get(data, "day"),
          minutes: Number(get(data, "minutes")),
          priority: old?.priority ?? parent.importance,
          prerequisites: old?.prerequisites ?? [],
          locked: data.has("locked"),
          content: old?.content,
        },
        old?.revision ?? 0,
        old?.id,
      );
      taskFormValues();
    });
  });
  dayField?.addEventListener("change", () => void draw().catch(fail));
  period?.addEventListener("change", () => void draw().catch(fail));
  await draw();
}
