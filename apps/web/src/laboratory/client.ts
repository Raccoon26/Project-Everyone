import type {
  LabConfiguration,
  LabLesson,
} from "../../../../packages/content-schema/src/laboratory.ts";
import {
  initialSeed,
  runLab,
  type LabInput,
  type Observation,
} from "../../../../packages/learning-engine/src/lab.ts";
import type { ContentKey } from "../../../../packages/content-schema/src/model.ts";
import type { LabLabels } from "./labels.ts";
import { plot } from "./plot.ts";

type LabState = {
  key: ContentKey;
  module: string;
  configuration: string;
  title: string;
  locale: string;
  discipline?: string;
  course?: ContentKey;
  unit?: ContentKey;
  config: LabConfiguration;
  defaults: LabInput;
  labels: LabLabels;
  profiles: LabLesson["profiles"];
  steps: LabLesson["steps"];
};

function bind(root: HTMLElement) {
  const state: LabState = JSON.parse(root.dataset.laboratory!);
  const { config, labels, defaults, profiles } = state;
  const find = <T extends HTMLElement = HTMLElement>(name: string) =>
    root.querySelector<T>("[data-lab-" + name + "]")!;
  const button = (name: string) => find<HTMLButtonElement>(name);
  const form = find<HTMLFormElement>("form");
  const field = <
    T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =
      HTMLInputElement,
  >(
    name: string,
  ) => form.elements.namedItem(name) as T;
  const step = find<HTMLSelectElement>("step");
  const status = find("status"),
    personal = find("personal");
  const table = find<HTMLTableSectionElement>("table");
  const initialTable = [...table.children];
  const axes = config.axes.map(({ label, unit }) => `${label} (${unit})`);
  const format = new Intl.NumberFormat(document.documentElement.lang, {
    maximumFractionDigits: 5,
  });
  const canvas = find<HTMLCanvasElement>("plot");
  const space = find<HTMLCanvasElement>("space");
  const progress = find<HTMLProgressElement>("progress");
  let job: AbortController | undefined;
  let wake: (() => void) | undefined;
  let paused = false;
  let latest:
    | {
        rows: Observation[];
        input: LabInput;
        seed: number;
        level: number;
        prediction: string;
      }
    | undefined;
  let kept: Observation[] = [];
  const rowsPerPage = 16;
  let rowOffset = 0;
  let zoom = 1,
    pan = 0;
  let projection: typeof import("./orbit.ts").projectOrbit | undefined;
  let showingSpace = false,
    freeze = false;
  const camera = { yaw: 0, pitch: 0.28, zoom: 1, center: false };
  const numeric = (value: number) => format.format(value);
  const level = () => Number(field<HTMLSelectElement>("level").value);
  const cameraButtons = [
    ...root.querySelectorAll<HTMLButtonElement>("[data-lab-camera]"),
  ];
  function enable() {
    find<HTMLFieldSetElement>("fields").disabled = Boolean(job);
    button("run").disabled = Boolean(job);
    button("stop").disabled = !job;
    button("pause").disabled = !job;
    button("pause").textContent = paused ? labels.resume : labels.pause;
    button("reset").disabled = false;
    button("keep").disabled = !latest || Boolean(job);
    button("save").disabled = !latest || Boolean(job);
    button("bookmark").disabled = false;
    progress.hidden = !job;
  }
  function showProfile() {
    const current = profiles.find((row) => row.level === level())!;
    find("guidance").textContent = current.guidance;
    for (const name of ["formula", "detail"] as const) {
      const entry = find(name);
      entry.hidden = !current[name];
      entry.textContent = current[name] ?? "";
    }
    for (const { key, minLevel } of config.variables) {
      const blocked = level() < minLevel;
      field(key).disabled = blocked;
      field(key).closest("label")!.hidden = blocked;
    }
  }
  function drawSpace() {
    if (!showingSpace || freeze || !latest || !projection) return;
    if (!projection(space, latest.rows, camera)) {
      closeSpace();
      status.textContent = labels.unavailable;
    }
  }
  function drawPlot() {
    canvas.hidden = !latest || showingSpace;
    if (
      latest &&
      !showingSpace &&
      !plot(canvas, latest.rows, kept, zoom, pan, axes)
    ) {
      canvas.hidden = true;
      status.textContent = labels.unavailable;
    }
  }
  function closeSpace() {
    if (space && showingSpace) {
      find("3d").hidden = true;
      space.width = 1;
      space.height = 1;
    }
    showingSpace = false;
    freeze = false;
    const control = cameraButtons.find(
      (entry) => entry.dataset.labCamera === "pause",
    );
    if (control) control.textContent = labels.pause;
    drawPlot();
  }
  function drawRows() {
    if (!latest) return;
    const rows = latest.rows;
    const fragment = document.createDocumentFragment();
    const end = Math.min(rowOffset + rowsPerPage, rows.length);
    for (let i = rowOffset; i < end; i++) {
      const point = rows[i]!;
      const row = document.createElement("tr");
      const x = document.createElement("th");
      x.scope = "row";
      x.textContent =
        numeric(point.x) + (point.label ? ` · ${point.label}` : "");
      x.lang = state.locale;
      const cells = [
        numeric(point.y) + (point.detail ? ` · ${point.detail}` : ""),
      ];
      if (config.model === "orbit") cells.push(numeric(point.z ?? 0));
      cells.push(kept[i] ? numeric(kept[i]!.y) : "—");
      row.append(
        x,
        ...cells.map((value) => {
          const cell = document.createElement("td");
          cell.textContent = value;
          cell.lang = state.locale;
          return cell;
        }),
      );
      fragment.append(row);
    }
    table.replaceChildren(fragment);
    find("row-pages").hidden = rows.length <= rowsPerPage;
    button("previous").disabled = rowOffset === 0;
    button("next").disabled = end === rows.length;
    find("row-range").textContent =
      `${numeric(rowOffset + 1)}–${numeric(end)} / ${numeric(rows.length)}`;
  }
  function show() {
    drawRows();
    find("plot-tools").hidden = false;
    find("legend").hidden = false;
    drawPlot();
    drawSpace();
  }
  function cancel() {
    job?.abort();
    wake?.();
  }
  async function execute() {
    if (job) return;
    const input = Object.fromEntries(
      config.variables.map(({ key, unit, minLevel }) => [
        key,
        {
          unit,
          value:
            level() < minLevel
              ? defaults[key]!.value
              : field(key).valueAsNumber,
        },
      ]),
    );
    const seed =
      config.model === "sample" ? field("seed").valueAsNumber : initialSeed;
    const requestedLevel = level();
    const prediction = field<HTMLTextAreaElement>("prediction").value;
    const controller = new AbortController();
    job = controller;
    paused = false;
    enable();
    status.textContent = labels.running;
    try {
      const { rows, cpuMs } = await runLab(config, input, seed, {
        signal: controller.signal,
        async checkpoint(done, total) {
          progress.value = done;
          progress.max = total;
          if (paused)
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          wake = undefined;
        },
      });
      latest = { rows, input, seed, level: requestedLevel, prediction };
      rowOffset = 0;
      progress.value = config.samples;
      root.dataset.labCpuMs = String(cpuMs);
      status.textContent = labels.ready;
      show();
    } catch (error) {
      status.textContent = controller.signal.aborted
        ? labels.cancelled
        : error instanceof Error && /Invalid|Unexpected/u.test(error.message)
          ? labels.invalid
          : labels.failed;
    } finally {
      job = undefined;
      paused = false;
      wake = undefined;
      enable();
    }
  }
  form.addEventListener(
    "invalid",
    () => {
      status.textContent = labels.invalid;
    },
    true,
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void execute();
  });
  form.addEventListener("reset", () => {
    cancel();
    latest = undefined;
    kept = [];
    rowOffset = 0;
    zoom = 1;
    pan = 0;
    closeSpace();
    table.replaceChildren(...initialTable);
    find("plot-tools").hidden = true;
    find("legend").hidden = true;
    find("row-pages").hidden = true;
    status.textContent = "";
    queueMicrotask(() => {
      showProfile();
      enable();
    });
  });
  form.addEventListener("change", (event) => {
    if (event.target === field("level")) showProfile();
  });
  button("pause").addEventListener("click", () => {
    if (!job) return;
    paused = !paused;
    if (!paused) wake?.();
    status.textContent = paused ? labels.paused : labels.running;
    enable();
  });
  button("stop").addEventListener("click", cancel);
  step.disabled = false;
  step.addEventListener("change", () => {
    find("step-text").textContent = state.steps[Number(step.value)]!;
  });
  button("keep").addEventListener("click", () => {
    if (!latest) return;
    kept = latest.rows;
    status.textContent = labels.kept;
    show();
  });
  button("previous").addEventListener("click", () => {
    rowOffset -= rowsPerPage;
    drawRows();
  });
  button("next").addEventListener("click", () => {
    rowOffset += rowsPerPage;
    drawRows();
  });
  for (const control of root.querySelectorAll<HTMLButtonElement>(
    "[data-lab-view]",
  ))
    control.addEventListener("click", () => {
      const action = control.dataset.labView;
      if (action === "reset") {
        zoom = 1;
        pan = 0;
      }
      if (action === "zoomIn" || action === "zoomOut")
        zoom = Math.min(
          4,
          Math.max(0.5, zoom * (action === "zoomIn" ? 1.25 : 0.8)),
        );
      if (action === "panLeft" || action === "panRight")
        pan = Math.min(
          300,
          Math.max(-300, pan + (action === "panLeft" ? -36 : 36)),
        );
      drawPlot();
    });
  canvas.addEventListener("contextlost", () => {
    canvas.hidden = true;
    status.textContent = labels.unavailable;
  });
  if (space) {
    button("open3d").addEventListener("click", async () => {
      if (!latest) return;
      try {
        projection ??= (await import("./orbit.ts")).projectOrbit;
        if (!latest || document.hidden) return;
        showingSpace = true;
        space.width = 640;
        space.height = 320;
        find("3d").hidden = false;
        drawSpace();
        drawPlot();
        if (showingSpace) cameraButtons[0]?.focus();
      } catch {
        status.textContent = labels.unavailable;
      }
    });
    for (const control of cameraButtons)
      control.addEventListener("click", () => {
        switch (control.dataset.labCamera) {
          case "left":
            camera.yaw -= 0.2;
            break;
          case "right":
            camera.yaw += 0.2;
            break;
          case "up":
            camera.pitch += 0.2;
            break;
          case "down":
            camera.pitch -= 0.2;
            break;
          case "zoomIn":
            camera.zoom = Math.min(2.5, camera.zoom * 1.25);
            break;
          case "zoomOut":
            camera.zoom = Math.max(0.5, camera.zoom * 0.8);
            break;
          case "reset":
            Object.assign(camera, { yaw: 0, pitch: 0.28, zoom: 1 });
            break;
          case "pause":
            freeze = !freeze;
            control.textContent = freeze ? labels.resume : labels.pause;
            break;
          case "close":
            closeSpace();
            button("open3d").focus();
            return;
        }
        drawSpace();
      });
    find<HTMLSelectElement>("structure").addEventListener("change", (event) => {
      camera.center = (event.target as HTMLSelectElement).value === "center";
      find("structure-text").textContent = camera.center
        ? labels.centerHelp
        : labels.orbitHelp;
      drawSpace();
    });
    space.addEventListener("contextlost", () => {
      closeSpace();
      status.textContent = labels.unavailable;
      button("open3d").focus();
    });
  }
  const context = (levelNumber: number) => ({
    discipline: state.discipline,
    course: state.course,
    unit: state.unit,
    level: levelNumber,
    explanation: state.locale,
  });
  const planner = find<HTMLFormElement>("planner");
  const planList = planner.elements.namedItem("plan") as HTMLSelectElement;
  const planStatus = find("plan-status");
  const planDate = planner.elements.namedItem("date") as HTMLInputElement;
  const plans = new Map<
    string,
    import("../../../../packages/progress-engine/src/planning.ts").Plan
  >();
  let today = "";
  function planBounds() {
    const plan = plans.get(planList.value);
    if (!plan) return;
    planDate.min = plan.calendar.start;
    planDate.max = plan.calendar.target;
    if (
      !planDate.value ||
      planDate.value < planDate.min ||
      planDate.value > planDate.max
    )
      planDate.value = [planDate.min, today, planDate.max].sort()[1]!;
  }
  find<HTMLDetailsElement>("plan").addEventListener("toggle", async (event) => {
    if (!(event.currentTarget as HTMLDetailsElement).open) return;
    try {
      const { openRecords, localDay } = await import("./records.ts");
      const progress = await openRecords();
      today = localDay();
      const { records } = await progress.query({
        kind: "study-plan",
        limit: 50,
      });
      const selected = planList.value;
      plans.clear();
      for (const row of records)
        if (row.kind === "study-plan") plans.set(row.id, row);
      planList.replaceChildren(
        ...[...plans.values()].map((plan) => new Option(plan.title, plan.id)),
      );
      if (plans.has(selected)) planList.value = selected;
      planList.disabled = button("plan-save").disabled = plans.size === 0;
      planStatus.textContent = plans.size ? "" : labels.planEmpty;
      planBounds();
    } catch {
      planStatus.textContent = labels.storage;
    }
  });
  planList.addEventListener("change", planBounds);
  planner.addEventListener("submit", async (event) => {
    event.preventDefault();
    const plan = plans.get(planList.value);
    if (!plan || button("plan-save").disabled) return;
    button("plan-save").disabled = true;
    try {
      const { openRecords, changed, writableKey } =
        await import("./records.ts");
      const progress = await openRecords();
      const id = await writableKey(
        progress,
        `lab:${plan.id}:${state.key.id}:${state.key.revision}`,
      );
      if (!(await progress.get(id)))
        await progress.planning.task(
          plan.id,
          {
            source: id,
            title: state.title.slice(0, 160),
            activity: "application",
            scheduled: planDate.value,
            minutes: Number(new FormData(planner).get("minutes")),
            priority: plan.importance,
            prerequisites: [],
            locked: false,
            content: state.key,
          },
          0,
          id,
        );
      changed();
      planStatus.textContent = labels.planSaved;
    } catch {
      planStatus.textContent = labels.storage;
    } finally {
      button("plan-save").disabled = false;
    }
  });
  button("save").addEventListener("click", async () => {
    if (!latest || button("save").disabled) return;
    const { rows, ...run } = latest;
    button("save").disabled = true;
    try {
      const { openRecords, changed, recordStamp } =
        await import("./records.ts");
      const progress = await openRecords();
      const at = recordStamp(context(run.level));
      const observation = {
        schemaVersion: 1,
        experiment: state.key,
        module: state.module,
        configuration: state.configuration,
        ...run,
        count: rows.length,
        observations: rows
          .filter(
            (_, i) =>
              i % Math.ceil(rows.length / 12) === 0 || i === rows.length - 1,
          )
          .map(({ x, y, z, label }) => ({ x, y, z, label })),
      };
      await progress.personal(
        {
          ...at,
          kind: "note",
          id: "n:" + crypto.randomUUID(),
          title: state.title.slice(0, 160),
          body: `${find<HTMLTextAreaElement>("notes").value}\n\n${JSON.stringify(observation, null, 2)}`,
          content: state.key,
          tags: ["laboratory"],
          created: at.at,
        },
        0,
      );
      changed();
      personal.textContent = labels.saved;
    } catch {
      personal.textContent = labels.storage;
    } finally {
      enable();
    }
  });
  button("bookmark").addEventListener("click", async () => {
    button("bookmark").disabled = true;
    try {
      const { openRecords, changed, recordStamp, writableKey } =
        await import("./records.ts");
      const progress = await openRecords();
      const at = recordStamp(context(level()));
      const id = await writableKey(
        progress,
        `b:lab:${state.key.id}:${state.key.revision}`,
      );
      if (!(await progress.get(id)))
        await progress.personal(
          {
            ...at,
            kind: "bookmark",
            id,
            content: state.key,
            title: state.title.slice(0, 160),
            tags: ["laboratory"],
          },
          0,
        );
      changed();
      personal.textContent = labels.bookmarked;
    } catch {
      personal.textContent = labels.storage;
    } finally {
      enable();
    }
  });
  globalThis.addEventListener("pagehide", () => {
    cancel();
    closeSpace();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      cancel();
      closeSpace();
    }
  });
  enable();
  showProfile();
}

for (const view of document.querySelectorAll<HTMLElement>("[data-laboratory]"))
  bind(view);
