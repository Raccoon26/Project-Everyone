import {
  entryIsSafe,
  itemLabel,
  itemMeta,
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
  if (
    !Array.isArray(index) ||
    !index.every(entryIsSafe) ||
    (path !== paths.home && path !== paths.courses && path !== paths.search)
  ) {
    status.textContent =
      "현재 탐색 데이터를 확인할 수 없습니다. 새로고침하거나 상단의 전체 학문 분야 링크를 이용하세요.";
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
      truncated && "검색어는 처음 120자까지만 사용합니다.",
      invalid && "알 수 없는 검색 또는 필터 값은 기본값으로 처리했습니다.",
    ]
      .filter(Boolean)
      .join(" ");
    status.textContent = awaitingQuery
      ? "검색어를 입력하세요."
      : (search ? "검색 결과 " : "과정 ") +
        data.total +
        "건 · " +
        data.page +
        "/" +
        data.pages +
        " 페이지";
    empty.hidden = awaitingQuery || data.total !== 0;
    empty.textContent = search
      ? "검색 결과가 없습니다. 다른 검색어를 사용하거나 필터를 초기화하세요."
      : "조건에 맞는 과정이 없습니다. 필터를 초기화하거나 다른 수준을 선택하세요.";

    const fragment = document.createDocumentFragment();
    for (const item of visible) {
      const node = row.content.cloneNode(true) as DocumentFragment;
      const link = node.querySelector<HTMLAnchorElement>("[data-entry-link]");
      if (link) {
        link.href = item.href;
        link.textContent = item.title;
      }
      setText(node, "[data-entry-label]", itemLabel(item));
      setText(node, "[data-entry-meta]", itemMeta(item));
      setText(node, "[data-entry-intro]", item.intro);
      fragment.append(node);
    }
    results.replaceChildren(fragment);
    results.hidden = visible.length === 0;
    pagination.replaceChildren();
    if (!awaitingQuery) {
      if (data.page > 1) addPage("이전 페이지", data.page - 1, filters);
      if (data.page < data.pages)
        addPage("다음 페이지", data.page + 1, filters);
    }
    pagination.hidden = pagination.children.length === 0;
  };

  const addPage = (label: string, page: number, filters: Query) => {
    const link = document.createElement("a");
    link.href = queryUrl(path, { ...filters, page });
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
    update(path + (raw ? "?" + raw : ""));
  });
  form
    .querySelector<HTMLAnchorElement>("[data-reset-catalog]")
    ?.addEventListener("click", (event) => {
      if (!isPlainClick(event)) return;
      event.preventDefault();
      update(path);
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
