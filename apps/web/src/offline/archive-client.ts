import {
  archiveParts,
  discardArchive,
  pendingArchive,
  prepareArchive,
  stageArchive,
  type ArchiveManifest,
  type ArchiveProgress,
  type ArchiveScope,
} from "../../../../packages/progress-engine/src/backup-archive.ts";
import {
  Conflict,
  type RestorePlan,
} from "../../../../packages/progress-engine/src/progress.ts";
import { changed, localProgress } from "../progress/local.ts";
import type { OfflineMessages } from "./messages.ts";

type FileHandle = {
  createWritable(): Promise<{
    write(part: Blob): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
};
type Picker = (options: { suggestedName: string }) => Promise<FileHandle>;

async function manager(root: HTMLElement) {
  if (!/(?:^|\/)offline\/$/u.test(location.pathname)) {
    root.hidden = true;
    return;
  }
  const t: OfflineMessages = JSON.parse(
    root.closest<HTMLElement>("[data-offline-view]")!.dataset.messages!,
  );
  const node = <T extends HTMLElement>(name: string) =>
    root.querySelector<T>("[data-archive-" + name + "]")!;
  const action = (name: string) => node<HTMLButtonElement>(name);
  const status = node("status"),
    meter = node<HTMLProgressElement>("progress"),
    scope = node<HTMLSelectElement>("scope");
  const file = node<HTMLInputElement>("file"),
    replace = node<HTMLInputElement>("replace"),
    summary = node("preview-result");
  const controls = [
    ...root.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLButtonElement
    >("button,input,select"),
  ];
  let exportManifest: ArchiveManifest | undefined;
  let importManifest: ArchiveManifest | undefined;
  let plan: RestorePlan | undefined;
  let current: AbortController | undefined;
  const progress = await localProgress();
  function actions() {
    for (const control of controls)
      control.disabled = Boolean(current) || !progress.store.persistent;
    action("pause").disabled = !current;
    action("save").disabled = Boolean(current) || !exportManifest;
    action("preview").disabled = Boolean(current) || !importManifest;
    replace.disabled = Boolean(current) || importManifest?.scope !== "all";
    action("commit").disabled =
      Boolean(current) ||
      !plan ||
      Boolean(plan?.conflicts || plan?.unavailable);
    action("stage").disabled =
      Boolean(current) || !file.files?.length || !progress.store.persistent;
  }
  function update(input: Parameters<ArchiveProgress>[0]) {
    meter.hidden = false;
    if (input.total) {
      meter.max = input.total;
      meter.value = input.rows;
    } else meter.removeAttribute("value");
    status.textContent =
      t.progress +
      " · " +
      t.total +
      " " +
      input.rows.toLocaleString() +
      " · " +
      input.bytes.toLocaleString() +
      " B";
  }
  async function run(fn: (signal: AbortSignal) => Promise<void>) {
    if (current || !progress.store.persistent) return;
    const ctl = new AbortController();
    current = ctl;
    actions();
    try {
      await fn(ctl.signal);
    } catch (error) {
      status.textContent = ctl.signal.aborted
        ? t.stopped
        : error instanceof Conflict
          ? t.changed
          : error instanceof DOMException && error.name === "QuotaExceededError"
            ? t.quota
            : t.generic;
      if (
        error instanceof Error &&
        /chunk \d+|checksum mismatch: \d+/iu.test(error.message)
      )
        status.textContent +=
          " " + error.message.replace(/[^0-9]+/gu, " ").trim();
      else if (
        error instanceof DOMException &&
        !ctl.signal.aborted &&
        error.name !== "QuotaExceededError"
      )
        status.textContent += " (" + error.name + ")";
    } finally {
      current = undefined;
      meter.hidden = true;
      actions();
    }
  }
  action("pause").addEventListener("click", () => current?.abort());
  action("discard").addEventListener(
    "click",
    () =>
      void run(async () => {
        await discardArchive(progress, "export");
        exportManifest = undefined;
        status.textContent = "";
      }),
  );
  action("discard-restore").addEventListener(
    "click",
    () =>
      void run(async () => {
        await discardArchive(progress, "restore");
        importManifest = undefined;
        plan = undefined;
        summary.textContent = "";
        status.textContent = "";
      }),
  );
  action("prepare").addEventListener(
    "click",
    () =>
      void run(async (signal) => {
        exportManifest = await prepareArchive(
          progress,
          scope.value as ArchiveScope,
          signal,
          update,
        );
        status.textContent =
          t.saveFile +
          " · " +
          exportManifest.rows.toLocaleString() +
          " " +
          t.total;
      }),
  );
  action("save").addEventListener(
    "click",
    () =>
      void run(async (signal) => {
        const manifest = exportManifest!;
        const name = "learning-" + manifest.created.slice(0, 10) + ".pebackup";
        const picker = (
          globalThis as typeof globalThis & { showSaveFilePicker?: Picker }
        ).showSaveFilePicker;
        if (picker) {
          const writer = await (
            await picker({ suggestedName: name })
          ).createWritable();
          try {
            for await (const part of archiveParts(progress, manifest, signal))
              await writer.write(part);
            signal.throwIfAborted();
            await writer.close();
          } catch (error) {
            await writer.abort().catch(() => undefined);
            throw error;
          }
        } else {
          const parts: Blob[] = [];
          for await (const part of archiveParts(progress, manifest, signal))
            parts.push(part);
          signal.throwIfAborted();
          const url = URL.createObjectURL(
            new Blob(parts, { type: "application/octet-stream" }),
          );
          const link = document.createElement("a");
          link.href = url;
          link.download = name;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
        }
        status.textContent = t.saved;
      }),
  );
  file.addEventListener("change", () => {
    importManifest = undefined;
    replace.checked = false;
    plan = undefined;
    summary.textContent = "";
    actions();
  });
  replace.addEventListener("change", () => {
    plan = undefined;
    summary.textContent = "";
    actions();
  });
  action("stage").addEventListener(
    "click",
    () =>
      void run(async (signal) => {
        const source = file.files?.[0];
        if (!source) return;
        plan = undefined;
        importManifest = await stageArchive(progress, source, signal, update);
        status.textContent = t.analyze;
      }),
  );
  action("preview").addEventListener(
    "click",
    () =>
      void run(async (signal) => {
        plan = await progress.previewArchive(
          importManifest!.sha256,
          replace.checked,
          signal,
        );
        summary.textContent = [
          t.total + " " + plan.total,
          t.duplicates + " " + plan.duplicates,
          t.conflicts + " " + plan.conflicts,
          t.badLinks + " " + plan.unavailable,
          ...plan.examples,
        ].join(" · ");
        status.textContent = t.analyze;
      }),
  );
  action("commit").addEventListener("click", () => {
    const prepared = plan;
    if (
      !prepared ||
      !confirm(prepared.replace ? t.confirmReplace : t.confirmMerge)
    )
      return;
    void run(async (signal) => {
      status.textContent = t.restoring;
      const result = await progress.restoreArchive(prepared, signal, (rows) =>
        update({ rows, bytes: 0, total: prepared.total }),
      );
      importManifest = undefined;
      plan = undefined;
      changed();
      status.textContent =
        t.done +
        " · " +
        t.total +
        " " +
        result.inserted +
        " · " +
        t.duplicates +
        " " +
        result.skipped;
    });
  });
  const saved = await pendingArchive(progress);
  if (saved) {
    scope.value = saved.scope;
    exportManifest = saved.manifest;
    status.textContent =
      (exportManifest ? t.saveFile : t.stopped) +
      " · " +
      saved.rows.toLocaleString() +
      " " +
      t.total;
  }
  if (!progress.store.persistent) status.textContent = t.unavailable;
  actions();
}

const root = document.querySelector<HTMLElement>("[data-offline-archive]");
if (root) void manager(root);
