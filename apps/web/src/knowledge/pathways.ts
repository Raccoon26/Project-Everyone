import {
  identity,
  type ContentKey,
} from "../../../../packages/content-schema/src/model.ts";
import {
  reference,
  type GraphContext,
  type GraphNode,
  type GraphReader,
} from "../../../../packages/knowledge-engine/src/graph.ts";
import { learningEvidence } from "../../../../packages/knowledge-engine/src/evidence.ts";
import {
  learningPath,
  pathAlgorithm,
  recommendations,
  reconcile,
  type Path,
} from "../../../../packages/knowledge-engine/src/path.ts";
import { schedulePath } from "../../../../packages/knowledge-engine/src/schedule.ts";
import {
  shift,
  type Assigned,
  type Calendar,
} from "../../../../packages/planning-engine/src/calendar.ts";
import type { RecordOf } from "../../../../packages/progress-engine/src/model.ts";
import {
  Conflict,
  type OrderKey,
} from "../../../../packages/progress-engine/src/store.ts";
import { changed, currentContext, localProgress } from "../progress/local.ts";
import { control, el, link, table } from "../progress/planning-ui.ts";
import { evidenceLabel, reasons, type KnowledgeLabels } from "./labels.ts";

type Saved = RecordOf<"learning-path">;
type Plan = RecordOf<"study-plan">;
type PathUI = {
  host: HTMLElement;
  detail: HTMLElement;
  status: HTMLElement;
  t: KnowledgeLabels;
  graph: GraphReader;
  context: () => GraphContext;
  today: () => string;
  display: (node: GraphNode) => string;
  map: string;
  path: string;
  localUrl: (href: string) => string;
  navigate: (path: string, node: ContentKey) => string;
  setScope: (scope: Partial<GraphContext>) => Promise<void>;
  show: (node: GraphNode, focus: boolean) => Promise<void>;
};

function input(
  label: string,
  type: string,
  value?: string,
  options?: Record<string, string>,
) {
  const field = el("input");
  field.type = type;
  if (value !== undefined) field.value = value;
  for (const [name, value] of Object.entries(options ?? {}))
    field.setAttribute(name, value);
  const element = el("label");
  element.append(
    type === "checkbox" ? field : label,
    type === "checkbox" ? " " + label : field,
  );
  return { field, element };
}

export function mountPathways(ui: PathUI) {
  const { host, detail, status, t, context, today, display, localUrl } = ui;
  const library = host.querySelector<HTMLUListElement>("[data-kn-saved]")!;
  const libraryMore = host.querySelector<HTMLButtonElement>(
    "[data-kn-saved-more]",
  )!;
  let next: OrderKey | undefined;
  let active: Saved | undefined;
  let pending = false;
  const report = (error: unknown) => {
    if (error instanceof DOMException && error.name === "AbortError") return;
    status.textContent = error instanceof Conflict ? t.pgConflict : t.pgFailure;
  };
  async function saved(reset: boolean) {
    if (reset) {
      next = undefined;
      library.replaceChildren();
    }
    const progress = await localProgress();
    const result = await progress.query({
      kind: "learning-path",
      limit: 20,
      after: next,
    });
    next = result.next;
    libraryMore.hidden = !next;
    for (const row of result.records) {
      if (row.kind !== "learning-path") continue;
      const node = await ui.graph.latest(row.goal.id);
      const item = el("li");
      item.append(
        control(node ? display(node) : t.knStateUnavailable, () => {
          void (async () => {
            const check = await reconcile(ui.graph, row);
            if (!check.goal) {
              status.textContent = t.knUnavailable;
              return;
            }
            const current = await ui.graph.node(check.goal);
            if (!current) {
              status.textContent = t.knUnavailable;
              return;
            }
            await ui.setScope(row.context);
            active = row;
            history.pushState(
              { knowledge: true },
              "",
              ui.navigate(ui.path, current),
            );
            await ui.show(current, true);
          })().catch(report);
        }),
      );
      library.append(item);
    }
  }
  libraryMore.addEventListener("click", () => void saved(false).catch(report));

  async function render(goal: GraphNode, signal: AbortSignal) {
    const progress = await localProgress();
    signal.throwIfAborted();
    if (active?.goal.id !== goal.id) active = undefined;
    const scoped = context();
    const plannerScope =
      goal.kind === "curriculum"
        ? { ...scoped, curriculum: reference(goal) }
        : scoped;
    const prior = active;
    let alternative = prior?.alternative ?? 0;
    const reported = new Map(
      (prior?.reported ?? []).map((key) => [identity(key), key]),
    );
    const hidden = new Map(
      (prior?.hidden ?? []).map((key) => [identity(key), key]),
    );
    const result = el("section");
    result.setAttribute("aria-label", t.knGaps);
    const actions = el("div");
    actions.className = "kn-controls";
    const generate = control(
      t.knGenerate,
      () => void run().catch(report),
      true,
    );
    let cancelGeneration: AbortController | undefined;
    const cancel = control(t.knCancel, () => cancelGeneration?.abort());
    cancel.hidden = true;
    actions.append(link(t.knMap, ui.navigate(ui.map, goal)), generate, cancel);
    detail.append(actions, result);
    if (prior) {
      const same = await reconcile(ui.graph, prior);
      signal.throwIfAborted();
      if (same.state !== "current") result.append(el("p", t.knUpdate));
      if (prior.plan) {
        const plan = await progress.get(prior.plan);
        if (plan?.kind === "study-plan")
          actions.append(
            link(
              plan.title,
              localUrl("/my-learning/planning/?plan=" + plan.id),
            ),
          );
      }
      actions.append(
        control(t.pgDelete, () => {
          if (pending || !window.confirm(t.pgDelete)) return;
          pending = true;
          void progress
            .remove({
              id: prior.id,
              expected: active?.revision ?? prior.revision,
            })
            .then(async () => {
              active = undefined;
              changed();
              await saved(true);
              await ui.show(goal, true);
            })
            .catch(report)
            .finally(() => {
              pending = false;
            });
        }),
      );
    }

    const query = await Promise.all([
      progress.query({ kind: "attempt", limit: 500 }),
      progress.query({ kind: "reading", limit: 250 }),
      progress.query({
        kind: "review-item",
        due: { through: Date.now() },
        limit: 250,
        ascending: true,
      }),
      progress.query({ kind: "exam-result", limit: 50 }),
    ]);
    signal.throwIfAborted();
    const evidenceRows = query.flatMap(({ records }) => records);
    let path: Path | undefined;

    async function persist(
      plan?: Parameters<typeof progress.planning.pathway>[3],
    ) {
      if (!path || pending) return;
      pending = true;
      status.textContent = t.pgSaving;
      try {
        const next = await progress.planning.pathway(
          {
            context: currentContext({
              country: plannerScope.country,
              subdivision: plannerScope.subdivision,
              curriculum: plannerScope.curriculum,
              discipline:
                goal.kind === "discipline" ? goal.id : goal.disciplines[0],
              course: goal.kind === "course" ? reference(goal) : undefined,
            }),
            goal: reference(goal),
            release: ui.graph.release,
            algorithm: pathAlgorithm,
            alternative,
            steps: path.steps.map(({ node }) => reference(node)),
            reported: [...reported.values()],
            hidden: [...hidden.values()],
          },
          active?.id,
          active?.revision,
          plan,
        );
        active = next;
        status.textContent = progress.store.persistent
          ? t.pgSaved
          : t.pgTemporary;
        changed();
        await saved(true);
        return next;
      } finally {
        pending = false;
      }
    }

    async function run(change = false) {
      cancelGeneration?.abort();
      cancelGeneration = new AbortController();
      const running = AbortSignal.any([signal, cancelGeneration.signal]);
      cancel.hidden = false;
      generate.disabled = true;
      status.textContent = t.knLoading;
      try {
        const evidence = learningEvidence(
          evidenceRows,
          plannerScope,
          Date.now(),
          [...reported.values()],
        );
        const search = (option: number) =>
          learningPath(ui.graph, goal, {
            context: plannerScope,
            evidence,
            alternative: option,
            signal: running,
          });
        const signature = (path: Path) =>
          path.steps.map(({ node }) => identity(node)).join("|");
        const previous = path ? signature(path) : undefined;
        let candidate: Path | undefined;
        let selected = alternative;
        for (let offset = change ? 1 : 0; offset <= 4; offset++) {
          const option = (alternative + offset) % 33;
          const next = await search(option);
          running.throwIfAborted();
          if (next.complete && (!change || signature(next) !== previous)) {
            candidate = next;
            selected = option;
            break;
          }
          if (!change && !candidate) candidate = next;
          if (!next.choices) break;
        }
        if (!candidate) {
          status.textContent = t.knNoAlternative;
          return;
        }
        path = candidate;
        alternative = selected;
        running.throwIfAborted();
        await draw(path, running);
        running.throwIfAborted();
        status.textContent = "";
      } finally {
        if (!signal.aborted) {
          cancel.hidden = true;
          generate.disabled = false;
          if (running.aborted) status.textContent = "";
        }
      }
    }

    async function draw(current: Path, signal: AbortSignal) {
      const recs = await recommendations(
        ui.graph,
        current,
        plannerScope,
        new Set(hidden.keys()),
        signal,
      );
      signal.throwIfAborted();
      result.replaceChildren(el("h3", t.knGaps), el("p", t.knSample));
      if (!current.complete) result.append(el("p", t.knIncomplete));
      const nodes = el("ol");
      for (const item of current.steps) {
        const id = identity(item.node);
        const entry = el("li");
        const title = item.node.href
          ? link(display(item.node), localUrl(item.node.href))
          : el("bdi", display(item.node));
        const reportInput = input(t.knReport, "checkbox");
        reportInput.field.checked = reported.has(id);
        const status = el(
          "p",
          [
            t[evidenceLabel[item.evidence.state]],
            reported.has(id) ? t.knReported : "",
          ]
            .filter(Boolean)
            .join(" · "),
        );
        reportInput.field.addEventListener("change", () => {
          if (reportInput.field.checked) reported.set(id, reference(item.node));
          else reported.delete(id);
          status.textContent = [
            t[evidenceLabel[item.evidence.state]],
            reported.has(id) ? t.knReported : "",
          ]
            .filter(Boolean)
            .join(" · ");
        });
        entry.append(title, status, reportInput.element);
        nodes.append(entry);
      }
      result.append(nodes);
      if (current.choices > 0)
        result.append(control(t.knChoices, () => void run(true).catch(report)));
      if (current.recommended.length) {
        const list = el("ul");
        for (const node of current.recommended) {
          const item = el("li");
          item.append(link(display(node), ui.navigate(ui.map, node)));
          list.append(item);
        }
        result.append(el("h3", t.knRecommended), list);
      }
      result.append(el("h3", t.knRecommendations));
      const advice = el("ul");
      advice.className = "kn-lines";
      for (const { node, reason } of recs) {
        const row = el("li");
        row.append(
          link(display(node), localUrl(node.href!)),
          " · " + t[reasons[reason]],
          control(t.knHide, () => {
            hidden.set(identity(node), reference(node));
            row.remove();
          }),
        );
        advice.append(row);
      }
      result.append(
        advice,
        link(t.knDiagnostic, localUrl("/my-learning/planning/diagnostic/")),
      );
      result.append(
        control(t.knSave, () => void persist().catch(report), true),
      );
      const options = await planOptions(current, signal);
      signal.throwIfAborted();
      result.append(options);
    }

    async function planOptions(current: Path, signal: AbortSignal) {
      const panel = el("section");
      panel.className = "kn-saved-plan";
      const plans = (
        await progress.query({ kind: "study-plan", limit: 250 })
      ).records
        .filter((record): record is Plan => record.kind === "study-plan")
        .filter(
          ({ context }) =>
            context.country === plannerScope.country &&
            context.subdivision === plannerScope.subdivision &&
            (context.curriculum ? identity(context.curriculum) : "") ===
              (plannerScope.curriculum
                ? identity(plannerScope.curriculum)
                : ""),
        );
      const selector = el("select");
      selector.append(new Option(t.knNewPlan, ""));
      for (const plan of plans)
        selector.append(new Option(plan.title, plan.id));
      selector.value = plans.some(({ id }) => id === active?.plan)
        ? active!.plan!
        : "";
      const label = el("label", t.knCurrentPlan);
      label.append(selector);
      const date = input(t.pgTo, "date", shift(today(), 30), {
        min: today(),
        max: shift(today(), 3660),
      });
      const minutes = input(t.knEstimate, "number", "25", {
        min: "1",
        max: "240",
      });
      const daily = input(t.plMinutes, "number", "45", {
        min: "1",
        max: "720",
      });
      const optionalGroup = el("fieldset");
      optionalGroup.append(el("legend", t.knInclude));
      const optional = current.recommended
        .filter((node) => node.href)
        .map((node) => ({
          node,
          ...input(display(node), "checkbox"),
        }));
      for (const { element } of optional)
        optionalGroup.append(element, el("br"));
      const skip = input(t.knSkip, "checkbox");
      const preview = el("div");
      const controls = el("div");
      controls.className = "kn-controls";
      const useExisting = () => {
        date.field.disabled = daily.field.disabled = Boolean(selector.value);
        preview.replaceChildren();
      };
      selector.addEventListener("change", useExisting);
      useExisting();
      controls.append(
        label,
        date.element,
        minutes.element,
        daily.element,
        skip.element,
      );
      for (const field of [date, minutes, daily, ...optional, skip])
        field.field.addEventListener("change", () => preview.replaceChildren());
      panel.append(el("h3", t.knPreview), controls);
      if (optional.length) panel.append(optionalGroup);
      panel.append(preview);
      if (current.complete)
        panel.append(
          control(t.knPreview, () => void prepare().catch(report), true),
        );

      async function prepare() {
        if (
          ![date.field, minutes.field, daily.field].every((field) =>
            field.reportValidity(),
          )
        )
          return;
        const selected = plans.find(({ id }) => id === selector.value);
        const start = today();
        const budget = Number(daily.field.value);
        const calendar: Calendar = selected?.calendar ?? {
          start,
          target: date.field.value,
          weekday: Array(7).fill(budget) as number[],
          exceptions: [],
          dailyMaximum: budget,
          weeklyMaximum: budget * 7,
          rest: 0,
          window: "any",
        };
        const existing: Assigned[] = [];
        for (let after: OrderKey | undefined; selected;) {
          const page = await progress.planning.tasks(selected.id, after);
          for (const task of page.records)
            if (task.kind === "study-task" && !task.pending)
              existing.push({
                key: task.source,
                available: true,
                fixed: true,
                complete: Boolean(task.completion),
                priority: task.priority,
                minutes: task.minutes,
                day: task.scheduled,
                dependencies: [],
              });
          after = page.next;
          if (!after) break;
        }
        const due = await progress.query({
          kind: "review-item",
          due: { through: Date.now() },
          limit: 5,
        });
        const reserve = due.records.some(
          (item) => item.context.country === plannerScope.country,
        );
        if (
          reserve &&
          !existing.some(({ key }) => key === "review-item:" + start)
        )
          existing.push({
            key: "review-item:" + start,
            available: true,
            fixed: true,
            complete: false,
            priority: 7,
            minutes: 15,
            day: start,
            dependencies: [],
          });
        signal.throwIfAborted();
        const output = schedulePath(
          current,
          calendar,
          start,
          Number(minutes.field.value),
          existing,
          optional.filter(({ field }) => field.checked).map(({ node }) => node),
          skip.field.checked
            ? current.steps
                .filter(
                  ({ node, evidence }) =>
                    reported.has(identity(node)) ||
                    evidence.state === "supported",
                )
                .map(({ node }) => reference(node))
            : [],
        );
        preview.replaceChildren(el("p", t.knSchedule));
        if (output.tasks.length)
          preview.append(
            table(
              t.knPreview,
              [t.knNode, t.pgTo, t.plMinutes],
              output.tasks.map((task) => [
                task.title,
                task.scheduled,
                task.minutes,
              ]),
            ),
          );
        for (const item of output.unassigned)
          preview.append(
            el(
              "p",
              (output.rows.get(item.key)?.title ?? "") +
                " · " +
                t[
                  item.reason === "availability"
                    ? "plNoContent"
                    : item.reason === "capacity"
                      ? "plCapacity"
                      : "plPrerequisite"
                ],
            ),
          );
        if (output.overload.length)
          preview.append(
            el("p", t.plCapacity + " · " + output.overload.join(", ")),
          );
        if (output.tasks.length)
          preview.append(
            control(
              t.knApply,
              () => {
                const apply = async () => {
                  const values = await persist({
                    target: selected
                      ? { id: selected.id, revision: selected.revision }
                      : undefined,
                    settings: {
                      title: display(goal).slice(0, 160),
                      goalType:
                        goal.kind === "course"
                          ? "course"
                          : goal.kind === "discipline"
                            ? "discipline"
                            : goal.kind === "curriculum"
                              ? "curriculum"
                              : goal.kind === "exam"
                                ? "entrance"
                                : "concept",
                      context: currentContext({
                        country: plannerScope.country,
                        subdivision: plannerScope.subdivision,
                        curriculum: plannerScope.curriculum,
                        discipline: goal.disciplines[0],
                      }),
                      currentLevel: 0,
                      targetLevel: goal.level ?? 0,
                      importance: 2,
                      calendar,
                      release: ui.graph.release,
                      diagnostics: [],
                    },
                    tasks: output.tasks,
                  });
                  if (values?.plan)
                    preview.replaceChildren(
                      link(
                        t.knCurrentPlan,
                        localUrl("/my-learning/planning/?plan=" + values.plan),
                      ),
                    );
                };
                void apply().catch(report);
              },
              true,
            ),
          );
      }
      return panel;
    }
    if (prior && prior.release === ui.graph.release) await run();
  }
  return { render, saved };
}
