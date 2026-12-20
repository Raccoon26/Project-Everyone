import { diagnostic } from "../beta/diagnostics.ts";
import {
  accountPath,
  transferLimit,
  type AccountStatus,
} from "../../../../infrastructure/account/contracts.ts";
import {
  exportBackup,
  inspectBackup,
} from "../../../../packages/progress-engine/src/backup.ts";
import { localProgress } from "../progress/local.ts";
import type { AccountLabels } from "./labels.ts";
import { syncView } from "./sync-view.ts";

type Member = Extract<AccountStatus, { account: string }>;
type Selection = { body: Blob; account: string };

const root = document.querySelector<HTMLElement>('[data-account="enabled"]');
if (root) setup(root);

function setup(page: HTMLElement) {
  function select<T extends HTMLElement = HTMLElement>(selector: string) {
    return page.querySelector<T>(selector)!;
  }
  const labels = JSON.parse(page.dataset.labels!) as AccountLabels;
  const guest = select("[data-account-guest]");
  const member = select("[data-account-member]");
  const title = select("#account-member-title");
  const confirmation = select<HTMLInputElement>("[data-account-confirm]");
  const status = select("[data-account-status]");
  const preview = select("[data-account-preview]");
  const countList = select("[data-account-counts]");
  const file = select<HTMLInputElement>("#account-file");
  const receipts = select("[data-account-receipts]");
  const transferList = select("[data-account-transfers]");
  const channel =
    "BroadcastChannel" in globalThis
      ? new BroadcastChannel("pe-account-session")
      : undefined;
  const number = new Intl.NumberFormat(page.lang);
  let session: Member | undefined;
  let selection: Selection | undefined;
  let busy = false;
  const sync = syncView(page);

  const say = (label: keyof AccountLabels) => {
    status.textContent = labels[label];
  };
  function clearPreview() {
    preview.hidden = true;
    countList.replaceChildren();
    select("[data-account-summary]").textContent = "";
    selection = undefined;
  }
  function render(next?: Member) {
    if (next?.account !== session?.account || next?.csrf !== session?.csrf) {
      clearPreview();
      confirmation.checked = false;
      file.value = "";
    }
    session = next;
    sync.set(next?.sync ? next : undefined);
    guest.hidden = Boolean(next);
    member.hidden = !next;
    select("[data-account-id]").textContent = next?.account ?? "";
    select("[data-account-fresh]").hidden = !next?.fresh;
    transferList.hidden = !next?.transfers.length;
    receipts.replaceChildren();
    for (const receipt of next?.transfers ?? []) {
      const entry = document.createElement("li");
      const link = document.createElement("a");
      link.href =
        accountPath + "transfer?" + new URLSearchParams({ id: receipt.id });
      link.textContent =
        labels.download + " (" + number.format(receipt.records) + ")";
      entry.append(link);
      receipts.append(entry);
    }
  }
  async function refresh() {
    try {
      const response = await fetch(accountPath + "session", {
        cache: "no-store",
        mode: "same-origin",
      });
      if (!response.ok) throw new Error("session");
      const current = (await response.json()) as AccountStatus;
      const previouslySignedIn = Boolean(session);
      render(current.account === null ? undefined : current);
      if (previouslySignedIn && !session) say("signedOut");
      return true;
    } catch {
      diagnostic("authentication", "unavailable");
      render();
      say("sessionFailed");
      return false;
    }
  }
  async function post(route: string, data: Blob | object, account?: string) {
    const headers = new Headers({
      "Content-Type":
        data instanceof Blob ? "application/x-ndjson" : "application/json",
    });
    if (session) headers.set("X-Account-CSRF", session.csrf);
    if (account) headers.set("X-Account-Target", account);
    return fetch(accountPath + route, {
      method: "POST",
      mode: "same-origin",
      cache: "no-store",
      headers,
      body: data instanceof Blob ? data : JSON.stringify(data),
    });
  }

  async function prepare(body: Blob, account: string) {
    if (body.size > transferLimit) {
      say("tooLarge");
      return;
    }
    const checked = await inspectBackup(body);
    if (session?.account !== account) return;
    if (!checked.header.rowCount) {
      say("empty");
      return;
    }
    selection = { body, account };
    select("[data-account-summary]").textContent =
      labels.accountRef +
      " " +
      account +
      " · " +
      labels.records +
      " " +
      number.format(checked.header.rowCount) +
      " · " +
      labels.bytes +
      " " +
      number.format(body.size);
    for (const [kind, count] of Object.entries(checked.counts)) {
      const entry = document.createElement("li");
      entry.textContent = kind + " · " + number.format(count);
      countList.append(entry);
    }
    preview.hidden = false;
    preview.querySelector("h3")?.focus();
    say("prepared");
  }

  async function action(name: string) {
    switch (name) {
      case "start": {
        const result = await post("start", {
          returnTo: globalThis.location.pathname,
          confirm: true,
        });
        if (!result.ok) throw new Error("start");
        const { location } = (await result.json()) as { location: string };
        const target = new URL(location);
        if (
          (globalThis.location.hostname === "127.0.0.1" &&
            target.origin === globalThis.location.origin &&
            target.pathname === accountPath + "review-provider") ||
          (target.origin === "https://accounts.google.com" &&
            target.pathname === "/o/oauth2/v2/auth")
        )
          globalThis.location.assign(target.href);
        else throw new Error("provider");
        return;
      }
      case "device":
      case "file": {
        clearPreview();
        if (!session) return;
        const account = session.account;
        if (name === "file") {
          const selected = file.files?.[0];
          if (selected) await prepare(selected, account);
          else say("empty");
        } else {
          try {
            const exported = await exportBackup(
              await localProgress(),
              undefined,
              transferLimit,
            );
            await prepare(new Blob([exported]), account);
          } catch (error) {
            if (
              error instanceof Error &&
              error.message === "Choose a narrower export scope"
            )
              say("tooLarge");
            else throw error;
          }
        }
        return;
      }
      case "cancel":
        clearPreview();
        select('[data-account-action="device"]').focus();
        say("cancel");
        return;
      case "transfer": {
        if (!selection || selection.account !== session?.account) return;
        const copy = await post("transfer", selection.body, selection.account);
        if (!copy.ok) {
          if (copy.status === 413) say("tooLarge");
          else {
            if (copy.status === 401 || copy.status === 409) await refresh();
            say("transferFailed");
          }
          return;
        }
        clearPreview();
        if (await refresh()) {
          transferList.querySelector("a")?.focus();
          say("transferred");
        }
        return;
      }
      case "logout":
      case "delete":
      case "revoke": {
        if (
          !session ||
          (name !== "logout" && (!session.fresh || !confirmation.checked))
        ) {
          say("confirmAccount");
          return;
        }
        const result = await post(name, {
          account: session.account,
          confirm: name,
        });
        if (!result.ok) throw new Error("account action");
        const account = session.account;
        render();
        if (name === "delete") sync.forget(account);
        guest.querySelector("button")?.focus();
        channel?.postMessage("refresh");
        say(name === "delete" ? "deleted" : "signedOut");
      }
    }
  }

  page.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>(
      "button[data-account-action]",
    );
    const name = button?.dataset.accountAction;
    if (!name || busy) return;
    busy = true;
    page.setAttribute("aria-busy", "true");
    void action(name)
      .catch(() => say(name === "transfer" ? "transferFailed" : "actionFailed"))
      .finally(() => {
        page.removeAttribute("aria-busy");
        busy = false;
      });
  });
  file.addEventListener("change", clearPreview);
  function checkOnReturn() {
    if (!busy) void refresh();
  }
  channel?.addEventListener("message", checkOnReturn);
  globalThis.addEventListener("focus", checkOnReturn);
  globalThis.addEventListener("pageshow", (event) => {
    if (event.persisted) checkOnReturn();
  });
  const failed =
    new URL(globalThis.location.href).searchParams.get("account") === "failed";
  if (failed)
    globalThis.history.replaceState(null, "", globalThis.location.pathname);
  void refresh().then((ok) => {
    if (!ok) return;
    if (failed) say("loginFailed");
    else status.textContent = "";
    if (session) title.focus();
  });
}
