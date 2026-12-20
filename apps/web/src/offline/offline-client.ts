import { diagnostic } from "../beta/diagnostics.ts";
import {
  installApplication,
  installAvailable,
  offlineRegistration,
  standalone,
} from "./register.ts";
import type { OfflineMessages } from "./messages.ts";

type Pack = {
  id: string;
  title: string;
  path: string;
  openPath?: string;
  language: string;
  release: string;
  course?: string;
  curriculum?: string;
  courseRevision?: string;
  revision: string;
  revisions: string[];
  bytes: number;
  files: number;
  state: string;
  saved?: string;
  outdated?: boolean;
};
type Current = { channel: string; packs: Pack[] };

function request<T>(
  worker: ServiceWorker,
  command: object,
  progress?: (bytes: number, total: number) => void,
) {
  return new Promise<T>((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      reject(new Error("retry"));
    }, 10 * 60_000);
    channel.port1.onmessage = ({ data }) => {
      if (data.progress !== undefined) {
        progress?.(data.progress, data.total);
        return;
      }
      clearTimeout(timer);
      channel.port1.close();
      if (data.ok) resolve(data.value as T);
      else reject(new Error(data.error));
    };
    worker.postMessage(command, [channel.port2]);
  });
}

function manage(root: HTMLElement) {
  const t: OfflineMessages = JSON.parse(root.dataset.messages!);
  const node = <T extends HTMLElement>(name: string) =>
    root.querySelector<T>("[data-offline-" + name + "]")!;
  const state = node("status"),
    packs = node("packs"),
    space = node("space"),
    review = node("review"),
    language = node<HTMLSelectElement>("language");
  const install = node<HTMLButtonElement>("install"),
    apply = node<HTMLButtonElement>("apply"),
    check = node<HTMLButtonElement>("check");
  const persist = node<HTMLButtonElement>("persist"),
    prune = node<HTMLButtonElement>("prune"),
    selected = node<HTMLButtonElement>("remove");
  const checked = new Set<string>(),
    running = new Set<string>();
  let reg: ServiceWorkerRegistration | undefined;
  let snapshot: Current | undefined;
  const statusText = (code: string) => {
    const labels: Partial<Record<string, string>> = {
      unavailable: t.unavailable,
      retry: t.retry,
      quota: t.quota,
      integrity: t.integrity,
      running: t.running,
      paused: t.stopped,
      tabs: t.tabs,
    };
    return labels[code] ?? t.generic;
  };
  const tell = (error: unknown) => {
    const code = error instanceof Error ? error.message : "";
    if (code === "quota") diagnostic("storage", "quota");
    else if (code === "integrity") diagnostic("integrity", "mismatch");
    else if (code !== "paused") diagnostic("offline", "unavailable");
    state.textContent = statusText(code);
  };
  const mb = (bytes: number) =>
    new Intl.NumberFormat(document.documentElement.lang, {
      maximumFractionDigits: 2,
    }).format(bytes / 1048576) + " MiB";
  const send = <T>(
    data: object,
    progress?: (bytes: number, total: number) => void,
  ) => {
    const worker = reg?.active;
    if (!worker) return Promise.reject(new Error("unavailable"));
    return request<T>(worker, data, progress);
  };
  function label<K extends keyof HTMLElementTagNameMap>(tag: K, text: string) {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
  }
  function button(text: string, action: () => void) {
    const element = label("button", text);
    element.type = "button";
    element.className = "ds-button";
    element.addEventListener("click", action);
    return element;
  }
  function network() {
    node("network").textContent = navigator.onLine ? t.online : t.offline;
  }
  function installState() {
    install.hidden = standalone() || !installAvailable();
    node("install-help").textContent = standalone()
      ? t.installed
      : t.installHelp;
  }
  network();
  globalThis.addEventListener("online", network);
  globalThis.addEventListener("offline", network);
  if (!/(?:^|\/)offline\/$/u.test(location.pathname)) {
    node("missing").hidden = false;
    return;
  }
  const updateSpace = async () => {
    const value = await navigator.storage?.estimate?.().catch(() => undefined);
    space.textContent =
      value?.quota !== undefined && value.usage !== undefined
        ? t.storage + " · " + mb(value.usage) + " / " + mb(value.quota)
        : t.unknown;
  };
  const reflectUpdate = () => {
    apply.hidden = !reg?.waiting;
    if (reg?.waiting) state.textContent = t.updating;
  };
  function render() {
    const entries = snapshot?.packs ?? [];
    review.hidden = snapshot?.channel !== "review";
    const filter = language.value;
    const tags = [...new Set(entries.map((entry) => entry.language))].sort();
    language.replaceChildren(
      new Option(t.all, ""),
      ...tags.map((tag) => new Option(tag, tag)),
    );
    language.value = tags.includes(filter) ? filter : "";
    const list = label("ul", "");
    list.className = "ds-stack";
    for (const pack of entries.filter(
      (entry) => !language.value || entry.language === language.value,
    )) {
      const item = label("li", "");
      item.dataset.packId = pack.id;
      const title = label("strong", pack.title);
      const region = label(
        "span",
        pack.course ? t.course + " " + pack.course : pack.release,
      );
      const metadata = label(
        "p",
        [
          pack.language,
          pack.curriculum ?? t.noCurriculum,
          t.revision + " " + (pack.courseRevision ?? pack.revision.slice(0, 8)),
          pack.revisions.length
            ? t.materialRevisions + " " + pack.revisions.join(", ")
            : undefined,
          mb(pack.bytes),
          pack.files + " " + t.assets,
        ]
          .filter(Boolean)
          .join(" · "),
      );
      const status = label(
        "p",
        pack.outdated
          ? t.updateAvailable
          : pack.state === "available"
            ? t.start
            : pack.state === "complete"
              ? t.complete
              : pack.state === "partial"
                ? t.partial
                : statusText(pack.state),
      );
      status.setAttribute("role", "status");
      const meter = label("progress", "");
      meter.hidden = true;
      meter.setAttribute("aria-label", t.progress + " · " + pack.title);
      const controls = label("div", "");
      controls.className = "ds-flex";
      const remove = label("label", t.remove);
      const selection = document.createElement("input");
      selection.type = "checkbox";
      selection.setAttribute("aria-label", t.remove + " · " + pack.title);
      selection.checked = checked.has(pack.id);
      selection.addEventListener("change", () => {
        if (selection.checked) checked.add(pack.id);
        else checked.delete(pack.id);
        selected.disabled = !checked.size;
      });
      remove.prepend(selection);
      const cancel = button(
        t.cancel,
        () => void act({ action: "cancel", id: pack.id }),
      );
      cancel.hidden = ![
        "running",
        "paused",
        "partial",
        "quota",
        "retry",
        "integrity",
      ].includes(pack.state);
      const pause = button(
        t.pause,
        () => void send({ action: "pause", id: pack.id }).catch(tell),
      );
      pause.hidden = pack.state !== "running";
      const add = button(
        pack.outdated
          ? t.update
          : pack.state === "complete"
            ? t.verify
            : pack.state === "paused" || pack.state === "partial"
              ? t.resume
              : pack.state === "available"
                ? t.start
                : t.retry,
        () => {
          if (running.has(pack.id)) return;
          running.add(pack.id);
          meter.hidden = false;
          add.disabled = true;
          pause.hidden = false;
          cancel.hidden = false;
          status.textContent = t.running;
          void send(
            { action: "download", id: pack.id },
            (downloaded, total) => {
              meter.max = total;
              meter.value = downloaded;
              status.textContent =
                t.running + " · " + mb(downloaded) + " / " + mb(total);
            },
          )
            .catch(tell)
            .finally(() => {
              running.delete(pack.id);
              void refresh().catch(tell);
            });
        },
      );
      add.disabled = pack.state === "running";
      controls.append(add, pause, cancel);
      if (pack.saved) {
        const open = label("a", t.open);
        open.href = pack.openPath ?? pack.path;
        controls.append(open);
      }
      if (pack.state !== "available") controls.append(remove);
      item.append(title, " · ", region, metadata, status, meter, controls);
      list.append(item);
    }
    packs.replaceChildren(list.childElementCount ? list : label("p", t.absent));
    selected.disabled = !checked.size;
  }
  async function refresh() {
    snapshot = await send<Current>({ action: "list" });
    render();
    await updateSpace();
  }
  async function act(data: object) {
    try {
      await send(data);
      state.textContent = t.ready;
      await refresh();
    } catch (error) {
      tell(error);
    }
  }
  language.addEventListener("change", render);
  selected.addEventListener("click", () => {
    const ids = [...checked];
    checked.clear();
    void act({ action: "delete", ids });
  });
  prune.addEventListener("click", () => void act({ action: "prune" }));
  install.addEventListener(
    "click",
    () =>
      void installApplication()
        .then((ok) => {
          if (ok) node("install-help").textContent = t.installed;
          install.hidden = true;
        })
        .catch(tell),
  );
  document.addEventListener("pe-install-ready", installState);
  globalThis.addEventListener("appinstalled", () => {
    install.hidden = true;
    node("install-help").textContent = t.installed;
  });
  installState();
  persist.hidden = !navigator.storage?.persist;
  persist.addEventListener(
    "click",
    () =>
      void navigator.storage
        .persist()
        .then((ok) => {
          state.textContent = ok ? t.persistent : t.temporary;
        })
        .catch(tell),
  );
  check.addEventListener(
    "click",
    () =>
      void reg
        ?.update()
        .then(async () => {
          reflectUpdate();
          await refresh();
        })
        .catch(tell),
  );
  apply.addEventListener("click", () => {
    if (reg?.waiting)
      void request(reg.waiting, { action: "activate" }).catch(tell);
  });
  if (!navigator.serviceWorker) {
    state.textContent = t.unavailable;
    return;
  }
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    reflectUpdate();
    void refresh()
      .then(() => {
        if (!reg?.waiting) state.textContent = t.ready;
      })
      .catch(tell);
  });
  void offlineRegistration()
    .then(async (registration) => {
      reg = registration;
      const observe = () => {
        const candidate = reg?.installing;
        candidate?.addEventListener("statechange", () => {
          if (candidate.state === "redundant") state.textContent = t.integrity;
          reflectUpdate();
        });
      };
      reg.addEventListener("updatefound", observe);
      observe();
      reflectUpdate();
      if (!reg.active) await navigator.serviceWorker.ready;
      state.textContent = reg.waiting ? t.updating : t.ready;
      check.disabled = false;
      prune.disabled = false;
      await refresh();
    })
    .catch(tell);
}

const root = document.querySelector<HTMLElement>("[data-offline-view]");
if (root) manage(root);
