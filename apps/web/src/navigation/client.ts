import { entryLabel, entryLevel } from "./catalog-messages.ts";
import {
  translator,
  resultMessage,
  type Messages,
} from "../../../../packages/localization/src/messages.ts";
import {
  localePath,
  routeLocale,
} from "../../../../packages/localization/src/routes.ts";

import {
  entryIsSafe,
  readQuery,
  queryUrl,
  selectEntries,
  type Query,
} from "./query.ts";
import { paths } from "./paths.ts";

export function mountCatalog(root: HTMLElement) {
  const form = root.querySelector<HTMLFormElement>("[data-catalog-form]");
  const results = root.querySelector<HTMLElement>("[data-catalog-results]");
  const row = root.querySelector<HTMLTemplateElement>("[data-catalog-row]");
  const status = root.querySelector<HTMLElement>("[data-catalog-status]");
  const warning = root.querySelector<HTMLElement>("[data-catalog-warning]");
  const empty = root.querySelector<HTMLElement>("[data-catalog-empty]");
  const pagination = root.querySelector<HTMLElement>("[data-catalog-pages]");
  if (!form || !results || !row || !status || !warning || !empty || !pagination)
    return;

  const index: unknown = parseIndex(root.dataset.index);
  const path = root.dataset.path;
  const locale = document.documentElement.lang;
  const prefix = routeLocale(location.pathname);
  const t = translator(
    locale,
    (parseIndex(root.dataset.messages) as Messages | null) ?? {},
  );
  if (
    !Array.isArray(index) ||
    !index.every(entryIsSafe) ||
    (path !== paths.home && path !== paths.courses && path !== paths.search)
  ) {
    status.textContent = t("invalidIndex");
    return;
  }

  const search = root.dataset.mode === "search";
  const coursePage = Number(root.dataset.page) || 1;
  const subject = form.querySelector<HTMLSelectElement>('[name="subject"]');
  const topic = form.querySelector<HTMLSelectElement>('[name="topic"]');
  const query = form.querySelector<HTMLInputElement>('[name="q"]');

  const options = {
    subjects: [...(subject?.options ?? [])]
      .map(({ value }) => value)
      .filter(Boolean),
    topics: [...(topic?.options ?? [])].flatMap(({ value, dataset }) =>
      dataset.subject ? [{ topic: value, subject: dataset.subject }] : [],
    ),
  };

  function updateTopics() {
    for (const option of topic?.options ?? []) {
      option.disabled = Boolean(
        subject?.value &&
        option.dataset.subject &&
        option.dataset.subject !== subject.value,
      );
    }
    if (topic?.selectedOptions[0]?.disabled) topic.value = "";
  }

  const render = () => {
    const initialPage = location.pathname.includes("/courses/page/")
      ? coursePage
      : 1;
    const { filters, truncated, invalid } = readQuery(
      new URLSearchParams(location.search),
      index,
      initialPage,
      options,
    );
    const awaitingQuery = search && !filters.q;
    const data = selectEntries(index, filters);
    const visible = awaitingQuery ? [] : data.items;

    for (const key of ["q", "subject", "topic", "level", "sort"] as const) {
      const field = form.elements.namedItem(key);
      if (
        field instanceof HTMLInputElement ||
        field instanceof HTMLSelectElement
      )
        field.value = filters[key];
    }
    updateTopics();
    const globalSearch =
      document.querySelector<HTMLInputElement>("#global-search");
    if (search && globalSearch) globalSearch.value = filters.q;

    warning.textContent = [
      truncated && t("truncated"),
      invalid && t("invalidOptions"),
    ]
      .filter(Boolean)
      .join(" ");
    status.textContent = awaitingQuery
      ? t("enterQuery")
      : t(resultMessage(locale, search, data.total), {
          count: data.total,
          page: data.page,
          pages: data.pages,
        });
    empty.hidden = awaitingQuery || data.total !== 0;
    empty.textContent = search ? t("noResults") : t("noMatches");

    const fragment = document.createDocumentFragment();
    for (const item of visible) {
      const node = row.content.cloneNode(true) as DocumentFragment;
      const link = node.querySelector<HTMLAnchorElement>("[data-entry-link]");
      if (link) {
        link.href = localePath(item.href, prefix);
        link.textContent = item.title;
      }
      setText(node, "[data-entry-label]", entryLabel(item, t));
      setText(
        node,
        "[data-entry-context]",
        [item.subjectName, item.topicName].filter(Boolean).join(" · "),
      );
      setText(
        node,
        "[data-entry-meta]",
        item.level === undefined
          ? ""
          : " · " + entryLevel(item.level, locale, t),
      );
      setText(node, "[data-entry-intro]", item.intro);
      fragment.append(node);
    }
    results.replaceChildren(fragment);
    results.hidden = visible.length === 0;
    pagination.replaceChildren();
    if (!awaitingQuery) {
      if (data.page > 1) addPage(t("previous"), data.page - 1, filters);
      if (data.page < data.pages) addPage(t("next"), data.page + 1, filters);
    }
    pagination.hidden = pagination.children.length === 0;
  };

  const addPage = (label: string, page: number, filters: Query) => {
    const link = document.createElement("a");
    link.href = queryUrl(localePath(path, prefix), { ...filters, page });
    link.textContent = label;
    link.addEventListener("click", (event) => {
      if (!isPlainClick(event)) return;
      event.preventDefault();
      update(link.href);
      status.tabIndex = -1;
      status.focus();
    });
    pagination.append(link);
  };

  const update = (url: string) => {
    const destination = new URL(url, location.origin);
    if (location.href !== destination.href)
      history.pushState(null, "", destination);
    render();
  };

  render();
  form.inert = false;
  form.removeAttribute("aria-disabled");
  window.addEventListener("popstate", render);
  subject?.addEventListener("change", updateTopics);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const values = new URLSearchParams();
    for (const [key, value] of new FormData(form))
      if (typeof value === "string" && value) values.set(key, value);
    const raw = values.toString();
    update(localePath(path, prefix) + (raw ? "?" + raw : ""));
  });
  form
    .querySelector<HTMLAnchorElement>("[data-reset-catalog]")
    ?.addEventListener("click", (event) => {
      if (!isPlainClick(event)) return;
      event.preventDefault();
      update(localePath(path, prefix));
      query?.focus();
    });
}

function isPlainClick(event: MouseEvent) {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey
  );
}

function setText(root: DocumentFragment, selector: string, value: string) {
  const element = root.querySelector(selector);
  if (element) element.textContent = value;
}

function parseIndex(value?: string): unknown {
  try {
    return JSON.parse(value ?? "");
  } catch {
    return null;
  }
}
