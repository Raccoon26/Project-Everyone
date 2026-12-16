import {
  currentContext,
  localProgress,
  notice,
  save,
  temporaryBackup,
} from "./local.ts";
import type { PlanningKey } from "./planning-labels.ts";
import type { ProgressMessages } from "./labels.ts";
import {
  clockZone,
  localDay,
  type Context,
} from "../../../../packages/progress-engine/src/model.ts";
import { key as stableKey } from "../../../../packages/content-schema/src/model.ts";
import { Conflict } from "../../../../packages/progress-engine/src/store.ts";

export type StudyUI = Awaited<ReturnType<typeof openPlanning>>;
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
) {
  const node = document.createElement(tag);
  if (text !== undefined) {
    node.textContent = text;
    node.dir = "auto";
  }
  return node;
}
export function link(title: string, href: string) {
  const result = el("a", title);
  result.href = href;
  return result;
}
export function control(
  title: string,
  callback: () => unknown,
  primary = false,
) {
  const button = el("button", title);
  button.type = "button";
  button.className = "ds-button" + (primary ? " ds-button--primary" : "");
  button.addEventListener("click", () => void callback());
  return button;
}
export function box(...nodes: Node[]) {
  const root = el("div");
  root.className = "pl-tools";
  root.append(...nodes);
  return root;
}
export function table(
  caption: string,
  heads: string[],
  rows: (string | number)[][],
) {
  const frame = el("div");
  frame.className = "pl-table";
  frame.tabIndex = 0;
  const result = el("table");
  result.className = "ds-table";
  result.append(el("caption", caption));
  const header = result.createTHead().insertRow();
  for (const title of heads) {
    const th = el("th", title);
    th.scope = "col";
    header.append(th);
  }
  const body = result.createTBody();
  for (const data of rows) {
    const row = body.insertRow();
    for (const value of data) row.append(el("td", String(value)));
  }
  frame.append(result);
  return frame;
}
export const get = (data: FormData, key: string) =>
  String(data.get(key) ?? "").trim();
export const value = (data: FormData, key: string) =>
  get(data, key) || undefined;
export function reference(text: string | undefined) {
  if (!text) return undefined;
  const [id, rev, extra] = text.split("@");
  if (extra) throw new Error("Invalid content reference");
  return stableKey.parse({ id, revision: rev ? Number(rev) : 1 });
}
export function contextFrom(data: FormData): Context {
  return currentContext({
    discipline: value(data, "discipline"),
    country: value(data, "country")?.toUpperCase(),
    subdivision: value(data, "subdivision")?.toUpperCase(),
    course: reference(value(data, "course")),
    unit: reference(value(data, "unit")),
    curriculum: reference(value(data, "curriculum")),
    exam: reference(value(data, "exam")),
    year: value(data, "year") ? Number(value(data, "year")) : undefined,
  });
}
export function field(
  form: HTMLFormElement,
  name: string,
  set: string | number | undefined,
) {
  const element = form.elements.namedItem(name);
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement
  )
    element.value = String(set ?? "");
}
export async function openPlanning(root: HTMLElement) {
  const pick = <T extends HTMLElement>(query: string) =>
    root.querySelector<T>(query);
  const output = pick("[data-pl-output]")!;
  const status = pick("[data-pl-status]")!;
  const app = pick("[data-pl-app]")!;
  const messages = JSON.parse(root.dataset.planningLabels!) as Record<
    PlanningKey,
    string
  >;
  const labels = JSON.parse(root.dataset.progressLabels!) as ProgressMessages;
  const path = location.pathname.split("/my-learning")[0] ?? "";
  const engine = await localProgress();
  status.textContent = engine.store.persistent ? "" : labels.pgTemporary;
  if (!engine.store.persistent) temporaryBackup(status, labels);
  app.hidden = false;
  const network = () => {
    pick("[data-pl-offline]")!.hidden = navigator.onLine;
  };
  globalThis.addEventListener("online", network);
  globalThis.addEventListener("offline", network);
  network();
  return {
    root,
    pick,
    output,
    status,
    labels,
    engine,
    msg: (key: PlanningKey) => messages[key],
    today: () => localDay(Date.now(), clockZone()),
    path: (p = "") => path + "/my-learning/planning/" + p,
    prefix: path,
    url: new URL(location.href),
    locale: root.dataset.locale ?? "en",
    say: (key: keyof ProgressMessages) => notice(status, labels, key),
    save: <T>(work: () => Promise<T>) =>
      save(status, labels, async () => work()),
    fail: (error: unknown) =>
      notice(
        status,
        labels,
        error instanceof Conflict ? "pgConflict" : "pgFailure",
      ),
  };
}
