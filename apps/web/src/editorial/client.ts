import {
  accountPath,
  type AccountStatus,
} from "../../../../infrastructure/account/contracts.ts";
import type {
  ContentKey,
  ContentRecord,
} from "../../../../packages/content-schema/src/model.ts";
import type { SectionLabels } from "../navigation/section-labels.ts";
import { difference } from "./difference.ts";

const root = document.querySelector<HTMLElement>("[data-editorial]");
if (root) setup(root);

type Member = Extract<AccountStatus, { account: string }>;
type Access = { role: string; actions: string[]; reviews: string[] };
type Item = ContentKey & { title: string; kind: string; state: string };
type Page = { items: Item[]; next: ContentKey | null };
type Detail = {
  record: ContentRecord;
  fingerprint: string;
  history: Pick<Item, "revision" | "state">[];
};

function setup(root: HTMLElement) {
  const t = JSON.parse(root.dataset.labels!) as SectionLabels<"editorial">;
  const number = new Intl.NumberFormat(root.lang);
  const get = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!;
  const status = get("[data-status]"),
    workspace = get("[data-workspace]");
  const results = get("[data-results]"),
    details = get("[data-details]");
  const detail = get("[data-detail]"),
    diff = get("[data-diff]"),
    output = get("[data-output]");
  const controls = get("[data-controls]"),
    nextButton = get<HTMLButtonElement>("[data-next]");
  const comparison = get<HTMLButtonElement>("[data-compare]");
  const history = get<HTMLSelectElement>("[data-history]");
  const filters = get<HTMLFormElement>("[data-filter]"),
    changes = get<HTMLFormElement>("[data-change]");
  const actions = get<HTMLSelectElement>('[name="action"]');
  let session: Member | undefined,
    access: Access | undefined,
    selected: Detail | undefined,
    next: ContentKey | null = null;
  let request: { body: string; id: string } | undefined,
    generation = 0,
    refreshVersion = 0,
    listVersion = 0,
    detailVersion = 0;
  const pretty = (value: unknown) => JSON.stringify(value, null, 2);
  const say = (message: string) => {
    status.textContent = message;
  };
  const show = (element: HTMLElement, value: unknown) => {
    element.textContent = pretty(value);
    element.hidden = false;
  };
  function reset() {
    generation++;
    listVersion++;
    detailVersion++;
    workspace.hidden = true;
    controls.hidden = true;
    details.hidden = true;
    session = undefined;
    access = undefined;
    selected = undefined;
    next = null;
    request = undefined;
    results.replaceChildren();
    history.replaceChildren();
    for (const element of [detail, diff, output]) element.replaceChildren();
    changes.reset();
  }
  async function call<T>(body: object): Promise<T> {
    if (!session) throw new Error("An editorial session is required");
    const account = session,
      epoch = generation;
    const result = await fetch(accountPath + "editorial/studio", {
      method: "POST",
      cache: "no-store",
      mode: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-Account-CSRF": account.csrf,
        "X-Account-Target": account.account,
      },
      body: JSON.stringify(body),
    });
    if (epoch !== generation) throw new Error(t.sessionChanged);
    const value: unknown = await result.json();
    if (epoch !== generation) throw new Error(t.sessionChanged);
    if (!result.ok) {
      const code = (value as { error?: string }).error;
      const message = code === "FORBIDDEN" ? t.forbidden : (code ?? t.failed);
      if (result.status === 401 || result.status === 403) {
        reset();
        say(message);
      } else show(output, value);
      throw new Error(message);
    }
    return value as T;
  }
  const report = (error: unknown) =>
    say(error instanceof Error ? error.message : t.failed);
  function option(select: HTMLSelectElement, value: string, label = value) {
    const row = document.createElement("option");
    row.value = value;
    row.textContent = label;
    select.append(row);
  }
  function fields() {
    for (const element of root.querySelectorAll<HTMLElement>("[data-for]"))
      element.hidden = !element.dataset.for?.split(" ").includes(actions.value);
  }
  function filterValues() {
    const query: Record<string, unknown> = Object.fromEntries(
      [...new FormData(filters)].filter(([, value]) => value !== ""),
    );
    if (typeof query.level === "string") query.level = Number(query.level);
    return query;
  }
  async function page(after?: ContentKey) {
    const version = ++listVersion;
    say(t.loading);
    const query = filterValues();
    if (after) query.after = after;
    let result: Page;
    try {
      result = await call<Page>({ view: "list", query });
    } catch (error) {
      if (version !== listVersion) return false;
      throw error;
    }
    if (version !== listVersion) return false;
    next = result.next;
    nextButton.disabled = !next;
    const active = document.activeElement;
    const focusedKey =
      active instanceof HTMLButtonElement && results.contains(active)
        ? active.dataset.revisionKey
        : undefined;
    let focusedButton: HTMLButtonElement | undefined;
    results.replaceChildren();
    for (const item of result.items) {
      const entry = document.createElement("li"),
        button = document.createElement("button");
      button.type = "button";
      button.className = "ds-button";
      button.dataset.revisionKey = item.id + "@" + item.revision;
      if (button.dataset.revisionKey === focusedKey) focusedButton = button;
      button.textContent =
        item.title +
        " · " +
        item.id +
        " @ " +
        item.revision +
        " · " +
        item.state;
      button.addEventListener("click", () =>
        open({ id: item.id, revision: item.revision }, true).catch(report),
      );
      entry.append(button);
      results.append(entry);
    }
    focusedButton?.focus({ preventScroll: true });
    say(
      t.shown.replace("{count}", number.format(result.items.length)) +
        (next ? " · " + t.more : ""),
    );
    return true;
  }
  async function open(target: ContentKey, focus = false) {
    const version = ++detailVersion;
    let result: Detail;
    try {
      result = await call<Detail>({ view: "detail", target });
    } catch (error) {
      if (version !== detailVersion) return;
      throw error;
    }
    if (version !== detailVersion) return;
    selected = result;
    details.hidden = false;
    diff.hidden = true;
    show(detail, selected);
    history.replaceChildren();
    for (const item of selected.history.filter(
      (item) => item.revision !== target.revision,
    ))
      option(
        history,
        String(item.revision),
        t.revision.replace("{count}", number.format(item.revision)) +
          " · " +
          item.state,
      );
    comparison.disabled = !history.options.length;
    if (focus) get("#editorial-detail").focus();
  }
  async function refresh() {
    const version = ++refreshVersion;
    try {
      const result = await fetch(accountPath + "session", {
        cache: "no-store",
        mode: "same-origin",
      });
      const current = (await result.json()) as AccountStatus;
      if (version !== refreshVersion) return;
      if (!current.account) {
        reset();
        say(t.signInRequired);
        return;
      }
      if (
        current.account === session?.account &&
        current.csrf === session.csrf &&
        access
      )
        return;
      reset();
      session = current;
      access = await call<Access>({ view: "status" });
      actions.replaceChildren();
      for (const action of access.actions) option(actions, action);
      const review = get<HTMLSelectElement>('[name="type"]');
      review.replaceChildren();
      for (const type of access.reviews) option(review, type);
      controls.hidden = !access.actions.length;
      get('[data-view="audit"]').hidden = access.role !== "operations";
      fields();
      workspace.hidden = false;
      if (await page()) say(t.role + " · " + access.role);
    } catch (error) {
      if (version !== refreshVersion) return;
      reset();
      report(error);
    }
  }
  filters.addEventListener("submit", (event) => {
    event.preventDefault();
    void page().catch(report);
  });
  nextButton.addEventListener("click", () => {
    if (next) void page(next).catch(report);
  });
  comparison.addEventListener(
    "click",
    () =>
      void (async () => {
        if (!selected) return;
        const { id, revision } = selected.record;
        const value = await call<{ previous: Detail; current: Detail }>({
          view: "compare",
          target: { id, revision },
          previous: { id, revision: Number(history.value) },
        });
        show(diff, difference(value.previous.record, value.current.record));
        say(t.compared);
      })().catch(report),
  );
  actions.addEventListener("change", fields);
  changes.addEventListener("submit", (event) => {
    event.preventDefault();
    const button = changes.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    )!;
    if (button.disabled) return;
    button.disabled = true;
    void (async () => {
      const form = new FormData(changes),
        val = (name: string) => String(form.get(name) ?? "").trim();
      const action = val("action"),
        reason = val("reason");
      let command: Record<string, unknown> = { action, reason };
      if (action === "batch") {
        const input = JSON.parse(val("batch")) as unknown;
        command = {
          ...(Array.isArray(input) ? { records: input } : (input as object)),
          action,
          reason,
          dryRun: form.has("dryRun"),
        };
      } else if (["stage", "activate", "rollback"].includes(action)) {
        command.release = val("release");
        if (action === "stage" && val("members"))
          command.members = JSON.parse(val("members"));
      } else {
        if (!selected) throw new Error(t.select);
        command = {
          ...command,
          target: {
            id: selected.record.id,
            revision: selected.record.revision,
          },
          fingerprint: selected.fingerprint,
        };
        if (action === "review") {
          command.type = val("type");
          command.outcome = val("outcome");
        }
        if (action === "verify-rights")
          command.grants = val("grants")
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean);
        if (action === "approve" && val("expiresBefore"))
          command.expiresBefore = val("expiresBefore");
        if (action === "retire") command.state = val("state");
        if (action === "withdraw") {
          command.category = val("category");
          if (val("replacementId"))
            command.replacement = {
              id: val("replacementId"),
              revision: Number(val("replacementRevision")),
            };
        }
      }
      const body = JSON.stringify(command);
      if (request?.body !== body) request = { body, id: crypto.randomUUID() };
      const result = await call({ view: "change", id: request.id, command });
      if (!["stage", "activate", "rollback"].includes(action)) await page();
      if (command.target) await open(command.target as ContentKey);
      show(output, result);
      say(action === "batch" && command.dryRun ? t.validated : t.completed);
    })()
      .catch(report)
      .finally(() => {
        button.disabled = false;
      });
  });
  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-view]"))
    button.addEventListener(
      "click",
      () =>
        void (async () => {
          const view = button.dataset.view;
          show(
            output,
            await call({
              view,
              ...(view === "statistics"
                ? { query: filterValues() }
                : view === "preview"
                  ? {
                      release: get<HTMLInputElement>(
                        '[name="previewRelease"]',
                      ).value.trim(),
                    }
                  : {}),
            }),
          );
          say(t.available);
        })().catch(report),
    );
  const channel =
    "BroadcastChannel" in globalThis
      ? new BroadcastChannel("pe-account-session")
      : undefined;
  if (channel)
    channel.onmessage = () => {
      reset();
      void refresh();
    };
  window.addEventListener("focus", () => void refresh());
  void refresh();
}
