import { diagnostic } from "../beta/diagnostics.ts";
import {
  PackedReleaseChanged,
  type PackedRead,
} from "../../../../packages/content-schema/src/packed-assets.ts";
import {
  reviewAsset,
  packedReview,
  withPackedReview,
} from "../assessment/packed-client.ts";
import {
  assetRoot,
  byteLimit,
  facets,
  type SearchManifest,
  type SearchResult,
} from "../../../../packages/content-schema/src/search/model.ts";
import {
  queryFrom,
  readCatalog,
  search,
  searchCache,
  type SearchQuery,
} from "../../../../packages/content-schema/src/search/query.ts";

type Labels = Record<string, string> & { kinds: Record<string, string> };
type Downloads = {
  downloads: { path: string; outdated: boolean }[];
  unavailable: number;
};

async function bytes(
  path: string,
  maximum: number,
  saved = false,
  scopedRead?: PackedRead,
) {
  if (
    !/^\/search-data\/(?:catalog|[a-f0-9]{64}|pack-[a-f0-9]{24}-[a-f0-9]{24})\.json$/u.test(
      path,
    ) ||
    maximum > byteLimit
  )
    throw new Error("Unexpected index path");
  const options: RequestInit = {
    redirect: "error",
    credentials: "omit",
    cache: path.endsWith("catalog.json") ? "no-cache" : "default",
  };
  const response =
    saved && !packedReview()
      ? await fetch(path + "?saved=1", options)
      : await reviewAsset(path, maximum, options, scopedRead);
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("content-length")) > maximum
  )
    throw new Error("Unavailable index");
  const payload = new Uint8Array(maximum);
  const stream = response.body.getReader();
  let length = 0;
  try {
    for (;;) {
      const next = await stream.read();
      if (next.done) break;
      if (length + next.value.length > maximum)
        throw new Error("Oversized index");
      payload.set(next.value, length);
      length += next.value.length;
    }
  } finally {
    await stream.cancel().catch(() => undefined);
  }
  return payload.subarray(0, length);
}

async function pointer(path: string, saved = false, scopedRead?: PackedRead) {
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(
      await bytes(path, 8192, saved, scopedRead),
    ),
  ) as unknown;
}

function downloads(signal: AbortSignal): Promise<Downloads> {
  const controller = navigator.serviceWorker?.controller;
  if (!controller) return Promise.resolve({ downloads: [], unavailable: 0 });
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const stop = () => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", stop);
      channel.port1.close();
      reject(new Error("Unavailable downloaded index"));
    };
    const timeout = setTimeout(stop, 5000);
    signal.addEventListener("abort", stop, { once: true });
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", stop);
      channel.port1.close();
      if (data.ok) resolve(data.value as Downloads);
      else reject(new Error("Unavailable downloaded index"));
    };
    controller.postMessage({ action: "search-downloads" }, [channel.port2]);
  });
}

function init(root: HTMLDetailsElement) {
  const node = <T extends HTMLElement>(name: string) =>
    root.querySelector<T>("[data-library-" + name + "]")!;
  const t = JSON.parse(root.dataset.searchText!) as Labels;
  const form = node<HTMLFormElement>("form"),
    list = node<HTMLOListElement>("list"),
    status = node("status");
  const results = node("results"),
    pages = node("pages"),
    number = node("page");
  const previous = node<HTMLAnchorElement>("previous"),
    next = node<HTMLAnchorElement>("next"),
    cancel = node<HTMLButtonElement>("cancel");
  const field = <T extends HTMLSelectElement | HTMLInputElement>(
    name: string,
  ) => form.elements.namedItem(name) as T;
  const filter = (facet: string) =>
    field<HTMLSelectElement | HTMLInputElement>("s-" + facet);
  const scope = field<HTMLSelectElement>("scope"),
    text = field<HTMLInputElement>("sq"),
    order = field<HTMLSelectElement>("so");
  const format = new Intl.NumberFormat(root.dataset.ui);
  const prefix = root.dataset.prefix?.replace(/\/$/u, "") ?? "";
  const mode = root.dataset.channel === "test" ? "test" : "public";
  const onlineRead = searchCache(bytes, 4 * 1024 * 1024);
  const savedRead = searchCache(
    (path, count) => bytes(path, count, true),
    4 * 1024 * 1024,
  );
  let online: Promise<SearchManifest> | undefined;
  let running: AbortController | undefined;
  let delay: ReturnType<typeof setTimeout> | undefined;
  let selectedPage = 1;
  const openCatalog = (scopedRead?: PackedRead, read = onlineRead) =>
    (online ??= pointer(assetRoot + "catalog.json", false, scopedRead)
      .then((input) => readCatalog(input, read, mode))
      .catch((error) => {
        online = undefined;
        throw error;
      }));

  function readForm(page: number) {
    const data = new URLSearchParams();
    for (const key of [
      "sq",
      "scope",
      "so",
      ...facets.map((facet) => "s-" + facet),
    ])
      if (field(key).value) data.set(key, field(key).value);
    data.set("sp", String(page));
    return queryFrom(data);
  }
  function setForm(query: SearchQuery, kind: string) {
    text.value = query.text;
    order.value = query.order;
    scope.value = kind;
    for (const facet of facets) {
      const value = query.filters[facet] ?? "";
      const control = filter(facet);
      if (
        control instanceof HTMLSelectElement &&
        value &&
        ![...control.options].some((option) => option.value === value)
      )
        control.add(new Option(value, value));
      control.value = value;
    }
  }
  function address(query: SearchQuery) {
    const url = new URL(location.href);
    url.searchParams.set("library", "1");
    for (const key of [
      "sq",
      "scope",
      "so",
      "sp",
      ...facets.map((facet) => "s-" + facet),
    ])
      url.searchParams.delete(key);
    if (query.text) url.searchParams.set("sq", query.text);
    if (scope.value === "saved") url.searchParams.set("scope", "saved");
    if (query.order === "desc") url.searchParams.set("so", "desc");
    if (query.page > 1) url.searchParams.set("sp", String(query.page));
    for (const [key, value] of Object.entries(query.filters))
      url.searchParams.set("s-" + key, value);
    return url;
  }
  function options(manifests: SearchManifest[], query: SearchQuery) {
    const names = Object.assign(
      {},
      ...manifests.map((manifest) => manifest.labels),
    ) as Record<string, string>;
    const languages = new Intl.DisplayNames([root.dataset.ui ?? "en"], {
      type: "language",
      fallback: "code",
    });
    for (const facet of facets) {
      const value = query.filters[facet] ?? "";
      const items = new Set(
        manifests.flatMap((data) => data.values[facet] ?? []),
      );
      if (value) items.add(value);
      const localized = (item: string) => {
        if (facet === "language") {
          try {
            return languages.of(item) ?? item;
          } catch {
            return item;
          }
        }
        if (facet === "kind") return t.kinds[item] ?? item;
        if (facet === "status")
          return item === "published" ? t.published! : t.retired!;
        return names[item] ?? item;
      };
      const field = filter(facet);
      const values = [...items].sort();
      if (field instanceof HTMLSelectElement)
        field.replaceChildren(
          new Option(t.all, ""),
          ...values.map((item) => new Option(localized(item), item)),
        );
      else
        field.list?.replaceChildren(
          ...values
            .slice(0, 128)
            .map((item) => new Option(localized(item), item)),
        );
      field.value = value;
    }
  }
  function link(label: string, path: string, saved: boolean) {
    const element = document.createElement("a");
    element.textContent = label;
    if (saved) element.setAttribute("href", path);
    else element.setAttribute("href", prefix + path);
    return element;
  }
  function render(rows: SearchResult[], saved: boolean) {
    list.replaceChildren(
      ...rows.map((row) => {
        const item = document.createElement("li");
        const title = document.createElement("strong");
        const name = document.createElement("bdi");
        name.lang = row.locale;
        if (row.status === "withdrawn") name.textContent = row.title;
        else name.append(link(row.title, row.href, saved));
        title.append(name);
        const metadata = document.createElement("p");
        metadata.className = "ds-meta";
        metadata.textContent = [
          t.kinds[row.kind],
          row.locale,
          `@${row.revision}`,
          row.translation
            ? `${t.translate} @${row.translation.revision}`
            : undefined,
          row.status === "withdrawn" ? t.retired : undefined,
        ]
          .filter(Boolean)
          .join(" · ");
        item.append(title, metadata);
        if (row.description) {
          const description = document.createElement("p");
          description.lang = row.locale;
          description.dir = "auto";
          description.textContent = row.description;
          item.append(description);
        }
        if (row.replacement)
          item.append(link(t.replacement!, row.replacement, saved));
        if (row.practice) {
          const action = link(t.practice!, row.practice, saved);
          action.className = "ds-button";
          item.append(action);
        }
        return item;
      }),
    );
  }
  function navigation(query: SearchQuery, total: number) {
    pages.hidden = total < 2;
    number.textContent =
      format.format(query.page) + " / " + format.format(total);
    previous.hidden = query.page <= 1;
    next.hidden = query.page >= total;
    previous.href = address({ ...query, page: query.page - 1 }).href;
    next.href = address({ ...query, page: query.page + 1 }).href;
  }
  async function run(page = 1, writeURL = true) {
    running?.abort();
    const controller = new AbortController();
    running = controller;
    const { signal } = controller;
    let query = readForm(page);
    if (writeURL) {
      const url = address(query);
      if (url.href !== location.href) history.pushState(null, "", url);
    }
    cancel.disabled = false;
    results.setAttribute("aria-busy", "true");
    status.textContent = t.loading!;
    let saved = scope.value === "saved" || !navigator.onLine;
    let manifests: SearchManifest[] = [];
    let missing = 0,
      outdated = false;
    try {
      const match = await withPackedReview(async (scopedRead) => {
        const activeRead = scopedRead
          ? searchCache(
              (path, count) => bytes(path, count, false, scopedRead),
              4 * 1024 * 1024,
            )
          : onlineRead;
        if (!saved) {
          try {
            manifests = [await openCatalog(scopedRead, activeRead)];
          } catch (error) {
            if (!navigator.serviceWorker?.controller) throw error;
            saved = true;
          }
        }
        if (saved) {
          const cached = await downloads(signal);
          missing = cached.unavailable;
          for (const entry of cached.downloads) {
            signal.throwIfAborted();
            try {
              manifests.push(
                await readCatalog(
                  await pointer(entry.path, true),
                  savedRead,
                  mode,
                ),
              );
              outdated ||= entry.outdated;
            } catch {
              missing++;
            }
          }
          // A query only uses one release. Preserve older downloads independently of the network.
          const current = manifests.at(0)?.release;
          const mixed = manifests.filter(
            (item) => item.release !== current,
          ).length;
          missing += mixed;
          if (mixed)
            manifests = manifests.filter((item) => item.release === current);
        }
        signal.throwIfAborted();
        const read = saved ? savedRead : activeRead;
        let match = await search(manifests, query, read, {
          signal,
          tolerateMissing: saved,
        });
        if (query.page > match.pages) {
          query = { ...query, page: match.pages };
          match = await search(manifests, query, read, {
            signal,
            tolerateMissing: saved,
          });
          history.replaceState(null, "", address(query));
        }
        return match;
      });
      signal.throwIfAborted();
      selectedPage = query.page;
      options(manifests, query);
      render(match.results, saved);
      navigation(query, match.pages);
      status.textContent = [
        saved ? t.offline : undefined,
        missing || match.missing ? t.partial : undefined,
        outdated ? t.older : undefined,
        match.count > 0 ? t.count + " " + format.format(match.count) : t.empty,
      ]
        .filter(Boolean)
        .join(" ");
    } catch (error) {
      if (!signal.aborted) {
        diagnostic("search", "unavailable");
        status.textContent =
          error instanceof PackedReleaseChanged
            ? (root.dataset.releaseChanged ?? t.unavailable!)
            : t.unavailable!;
        list.replaceChildren();
        pages.hidden = true;
      }
    } finally {
      if (running === controller) {
        running = undefined;
        cancel.disabled = true;
        results.setAttribute("aria-busy", "false");
      }
    }
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    clearTimeout(delay);
    void run();
  });
  form.addEventListener("change", (event) => {
    if (event.target !== text) {
      clearTimeout(delay);
      void run();
    }
  });
  text.addEventListener("input", () => {
    clearTimeout(delay);
    running?.abort();
    delay = setTimeout(() => void run(), 300);
  });
  form.addEventListener("reset", () => {
    clearTimeout(delay);
    setTimeout(() => void run(), 0);
  });
  for (const [button, direction] of [
    [previous, -1],
    [next, 1],
  ] as const)
    button.addEventListener("click", (event) => {
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        !event.altKey
      ) {
        event.preventDefault();
        void run(selectedPage + direction);
      }
    });
  cancel.addEventListener("click", () => {
    clearTimeout(delay);
    running?.abort();
    status.textContent = t.cancelled!;
  });
  function initial() {
    const params = new URLSearchParams(location.search),
      query = queryFrom(params);
    clearTimeout(delay);
    running?.abort();
    if (!query.text && !params.has("sq") && params.get("q"))
      query.text = params.get("q")!.slice(0, 160);
    setForm(query, params.get("scope") === "saved" ? "saved" : "all");
    root.open = params.get("library") === "1";
    if (root.open) void run(query.page, false);
    else status.textContent = "";
  }
  root.addEventListener("toggle", () => {
    if (root.open && !running && !status.textContent) void run(1, false);
    if (!root.open && running) {
      running.abort();
      status.textContent = "";
    }
  });
  globalThis.addEventListener("popstate", initial);
  globalThis.addEventListener("online", () => {
    online = undefined;
    if (root.open) void run(selectedPage, false);
  });
  globalThis.addEventListener("offline", () => {
    if (root.open) void run(selectedPage, false);
  });
  globalThis.addEventListener("pagehide", () => {
    clearTimeout(delay);
    running?.abort();
  });
  initial();
}

for (const root of document.querySelectorAll<HTMLDetailsElement>(
  "[data-library]",
))
  init(root);
