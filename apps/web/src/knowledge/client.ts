import {
  contentId,
  identity,
  key,
  type ContentKey,
} from "../../../../packages/content-schema/src/model.ts";
import {
  localePath,
  routeLocale,
} from "../../../../packages/localization/src/routes.ts";
import {
  applies,
  inEffect,
  matchesScope,
  type GraphContext,
  type GraphNode,
  type GraphReader,
  type Relation,
} from "../../../../packages/knowledge-engine/src/graph.ts";
import { openGraph } from "../../../../packages/knowledge-engine/src/assets.ts";
import {
  clockZone,
  localDay,
} from "../../../../packages/progress-engine/src/model.ts";
import { currentContext } from "../progress/local.ts";
import { control, el, link } from "../progress/planning-ui.ts";
import { relationLabel, type KnowledgeLabels } from "./labels.ts";
import { mountPathways } from "./pathways.ts";

type Neighbor = {
  edge: Relation;
  node: GraphNode;
  label: keyof KnowledgeLabels;
};
const today = () => localDay(Date.now(), clockZone());

for (const host of document.querySelectorAll<HTMLElement>("[data-knowledge]")) {
  const t = JSON.parse(host.dataset.labels!) as KnowledgeLabels;
  const personal = host.dataset.knowledge === "personal";
  const get = <T extends HTMLElement>(name: string) =>
    host.querySelector<T>("[data-kn-" + name + "]")!;
  const status = get("status");
  const ready = get("ready");
  const detail = get("detail");
  const group = get<HTMLSelectElement>("group");
  const country = get<HTMLSelectElement>("country");
  const subdivision = get<HTMLInputElement>("subdivision");
  const curriculum = get<HTMLSelectElement>("curriculum");
  const directory = get<HTMLUListElement>("directory");
  const more = get<HTMLButtonElement>("directory-more");
  const prefix = routeLocale(location.pathname, [
    document.documentElement.lang,
  ]);
  const locale = document.documentElement.lang;
  const localUrl = (href: string) => localePath(href, prefix);
  const display = (node: GraphNode) =>
    Object.hasOwn(node.translations, locale)
      ? node.translations[locale]!
      : node.title;
  let graph: GraphReader;
  let directoryPage: number | undefined = 0;
  let directoryRun = new AbortController();
  let selected: GraphNode | undefined;
  let pageRun = new AbortController();
  const context = (): GraphContext => ({
    country: country.value || undefined,
    subdivision: subdivision.value || undefined,
    curriculum: curriculum.value ? parseKey(curriculum.value) : undefined,
    asOf: today(),
  });
  const allowed = (node: GraphNode) =>
    matchesScope(node.scope, context()) && inEffect(node.dates, today());
  function parseKey(input: string | null) {
    if (!input) return undefined;
    const [id, revision, rest] = input.split("@");
    if (rest !== undefined || !revision || !/^[1-9][0-9]*$/.test(revision))
      return undefined;
    return key.safeParse({ id, revision: Number(revision) }).data;
  }

  function navigate(path: string, node: ContentKey) {
    const href = new URL(path, location.href);
    href.searchParams.set("id", node.id);
    href.searchParams.set("rev", String(node.revision));
    if (country.value) href.searchParams.set("country", country.value);
    if (subdivision.value)
      href.searchParams.set("subdivision", subdivision.value);
    if (curriculum.value) href.searchParams.set("curriculum", curriculum.value);
    return href.pathname + href.search;
  }
  const pagePath = personal ? host.dataset.path! : host.dataset.map!;
  const label = (element: HTMLElement, node: GraphNode) => {
    element.lang = Object.hasOwn(node.translations, locale)
      ? locale
      : node.locale;
    element.dir = "auto";
    return element;
  };

  function nodeLink(node: GraphNode) {
    const href = navigate(pagePath, node);
    const anchor = label(link(display(node), href), node);
    if (selected && identity(selected) === identity(node))
      anchor.setAttribute("aria-current", "true");
    anchor.addEventListener("click", (event) => {
      if (
        event.button ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      event.preventDefault();
      history.pushState({ knowledge: true }, "", href);
      void show(node, true).catch(fail);
    });
    return anchor;
  }
  function fail(error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    status.replaceChildren(
      t.knFailure,
      " ",
      control(t.knRetry, () => void start()),
    );
  }
  async function list(reset: boolean) {
    if (reset) {
      directoryRun.abort();
      directoryRun = new AbortController();
      directoryPage = 0;
      directory.replaceChildren();
    }
    if (directoryPage === undefined) return;
    const { signal } = directoryRun;
    more.hidden = true;
    const result = await graph.list(group.value, directoryPage, signal);
    const items = await Promise.all(
      result.items.map((ref) => graph.node(ref, signal)),
    );
    signal.throwIfAborted();
    directory.querySelector("[data-empty]")?.remove();
    for (const item of items) {
      if (!item || !allowed(item)) continue;
      const row = el("li");
      const anchor = nodeLink(item);
      anchor.dataset.node = identity(item);
      row.append(anchor);
      directory.append(row);
    }
    directoryPage = result.next;
    more.hidden = directoryPage === undefined;
    if (!directory.children.length) {
      const item = el("li", t.knNoScope);
      item.dataset.empty = "";
      directory.append(item);
    }
  }
  async function curricula(restore = curriculum.value) {
    const found = await graph.list("curriculum");
    const entries = await Promise.all(
      found.items.map((ref) => graph.node(ref)),
    );
    curriculum.replaceChildren(new Option(t.international, ""));
    for (const item of entries)
      if (item && allowed(item))
        curriculum.add(new Option(display(item), identity(item)));
    currency(restore);
  }
  function currency(restore: string) {
    if ([...curriculum.options].some((option) => option.value === restore))
      curriculum.value = restore;
  }

  const paths = personal
    ? mountPathways({
        host,
        detail,
        status,
        t,
        context,
        today,
        display,
        map: host.dataset.map!,
        path: host.dataset.path!,
        localUrl,
        navigate,
        get graph() {
          return graph;
        },
        setScope,
        show,
      })
    : undefined;

  function setRegion(scope: Partial<GraphContext>) {
    country.value = scope.country ?? "";
    subdivision.value = scope.subdivision ?? "";
    if (
      !subdivision.checkValidity() ||
      !subdivision.value.startsWith(country.value + "-")
    )
      subdivision.value = "";
    curriculum.value = "";
    group.value = "discipline";
  }

  async function setScope(scope: Partial<GraphContext>) {
    setRegion(scope);
    await curricula(scope.curriculum ? identity(scope.curriculum) : "");
    await list(true);
  }

  function visualize(current: GraphNode, neighbors: Neighbor[]) {
    const section = el("section");
    const heading = el("h3", t.knVisual);
    const viewport = el("div");
    viewport.className = "kn-map";
    viewport.tabIndex = 0;
    viewport.setAttribute("role", "region");
    viewport.setAttribute("aria-label", t.knVisual);
    const columns = el("div");
    columns.className = "kn-columns";
    const row = (side: Neighbor[], name: string) => {
      const block = el("div");
      block.className = "kn-column";
      block.append(el("strong", name));
      for (const { node } of side.slice(0, 6)) block.append(nodeLink(node));
      return block;
    };
    const focus = label(el("div", display(current)), current);
    focus.className = "kn-focus-node";
    focus.setAttribute("aria-current", "true");
    const prior = neighbors.filter(
      ({ label }) => label === "knRequired" || label === "knRecommended",
    );
    const onward = neighbors.filter(({ label }) => label === "knFollow");
    const nearby = neighbors.filter(
      ({ label }) =>
        !["knRequired", "knRecommended", "knFollow"].includes(label),
    );
    columns.append(
      row(prior, prior.length ? t.knRequired : ""),
      focus,
      onward.length
        ? row(onward, t.knFollow)
        : row(nearby, nearby.length ? t.knRelated : ""),
    );
    const controls = el("div");
    controls.className = "kn-controls";
    let factor = 1;
    const zoom = (delta: number) => {
      factor = Math.min(1.8, Math.max(0.8, factor + delta));
      columns.style.fontSize = factor + "em";
    };
    const sign = document.documentElement.dir === "rtl" ? -1 : 1;
    controls.append(
      control(t.knZoomOut, () => zoom(-0.15)),
      control(t.knZoomIn, () => zoom(0.15)),
      control(t.knMoveStart, () => viewport.scrollBy({ left: -160 * sign })),
      control(t.knMoveEnd, () => viewport.scrollBy({ left: 160 * sign })),
      control(t.knCenter, () => {
        factor = 1;
        zoom(0);
        focus.scrollIntoView({ block: "nearest", inline: "center" });
      }),
    );
    viewport.append(columns);
    section.append(heading, controls, viewport);
    return section;
  }

  async function show(node?: GraphNode, focus = false) {
    pageRun.abort();
    pageRun = new AbortController();
    const { signal } = pageRun;
    selected = node && allowed(node) ? node : undefined;
    for (const item of directory.querySelectorAll("a[aria-current]"))
      item.removeAttribute("aria-current");
    if (selected)
      directory
        .querySelector("a[data-node='" + CSS.escape(identity(selected)) + "']")
        ?.setAttribute("aria-current", "true");
    if (!selected) {
      status.textContent = "";
      detail.replaceChildren(
        el("p", t[node ? "knNoScope" : personal ? "knChoose" : "knAll"]),
      );
      return;
    }
    node = selected;
    const current = node;
    const name = label(el("h2", display(current)), current);
    name.tabIndex = -1;
    const subtitle = el(
      "p",
      [
        t.knNode,
        current.level === undefined ? undefined : "LEVEL " + current.level,
        current.year,
        current.levelCode,
        current.period,
      ]
        .filter((value) => value !== undefined)
        .join(" · "),
    );
    detail.replaceChildren(name, subtitle);
    if (focus) name.focus();
    if (current.summary) {
      const summary = el("p", current.summary);
      summary.lang = current.locale;
      summary.dir = "auto";
      detail.append(summary);
    }
    if (current.href) detail.append(link(t.knOpen, localUrl(current.href)));
    if (current.unavailable) detail.append(el("p", t.knUnavailable));
    if (paths) {
      status.textContent = "";
      await paths.render(current, signal);
      return;
    }

    const actions = el("div");
    actions.className = "kn-controls";
    actions.append(link(t.knUseGoal, navigate(host.dataset.path!, current)));
    if (history.state?.knowledge)
      actions.prepend(control(t.knBack, () => history.back()));
    const toggle = el("input");
    toggle.type = "checkbox";
    const inputLabel = el("label");
    inputLabel.append(toggle, " " + t.knHideRelated);
    actions.append(inputLabel);
    const map = el("div");
    const text = el("div");
    const moreEdges = control(
      t.knMore,
      () => void fetchNeighbors().catch(fail),
    );
    moreEdges.hidden = true;
    const neighbors: Neighbor[] = [];
    let next: number | undefined = 0;
    detail.append(actions, map, text, moreEdges);

    function draw() {
      const visible = neighbors.filter(
        ({ label }) =>
          !toggle.checked ||
          label === "knRequired" ||
          label === "knRecommended" ||
          label === "knFollow",
      );
      map.replaceChildren();
      if (visible.length) map.append(visualize(current, visible));
      text.replaceChildren(el("h3", t.knText), el("p", t.knPartial));
      const sections = new Map<keyof KnowledgeLabels, HTMLUListElement>();
      for (const { node, edge, label } of visible) {
        let list = sections.get(label);
        if (!list) {
          list = el("ul");
          list.className = "kn-lines";
          sections.set(label, list);
          text.append(el("h4", t[label]), list);
        }
        const item = el("li");
        item.append(nodeLink(node));
        if (edge.anyOf) item.append(" · " + t.knOr + " (" + edge.anyOf + ")");
        if (label === "knFollow" && edge.type === "recommended")
          item.append(" · " + t.knRecommended);
        if (edge.reason) item.append(el("p", edge.reason));
        if (label === "knFollow") item.append(followup(node));
        list.append(item);
      }
      if (!sections.size) text.append(el("p", t.knNone));
    }
    function followup(node: GraphNode) {
      const box = el("details");
      box.append(el("summary", t.knRequired));
      box.addEventListener("toggle", () => {
        if (!box.open || box.children.length > 1) return;
        const items = el("ul");
        box.append(items);
        void (async () => {
          const extra = await graph.adjacent(node, 0, signal);
          for (const relation of extra.items) {
            if (
              relation.type !== "required" ||
              identity(relation.source) !== identity(node) ||
              identity(relation.target) === identity(current) ||
              !applies(relation, context())
            )
              continue;
            const prerequisite = await graph.node(relation.target, signal);
            if (!prerequisite || !allowed(prerequisite)) continue;
            const row = el("li");
            row.append(nodeLink(prerequisite));
            if (relation.anyOf) row.append(" · " + t.knOr);
            items.append(row);
          }
          if (node.unavailable) items.append(el("li", t.knUnavailable));
          if (extra.next !== undefined) items.append(el("li", t.knPartial));
          if (!items.children.length) items.append(el("li", t.knNone));
        })().catch(fail);
      });
      return box;
    }
    async function fetchNeighbors() {
      if (next === undefined) return;
      moreEdges.disabled = true;
      const found = await graph.adjacent(current, next, signal);
      next = found.next;
      const ctx = context();
      for (const edge of found.items) {
        if (!applies(edge, ctx)) continue;
        const incoming = identity(edge.target) === identity(current);
        const neighbor = await graph.node(
          incoming ? edge.source : edge.target,
          signal,
        );
        if (!neighbor || !allowed(neighbor)) continue;
        const caption =
          incoming && (edge.type === "required" || edge.type === "recommended")
            ? "knFollow"
            : incoming && edge.type === "contains"
              ? "knParents"
              : relationLabel[edge.type];
        neighbors.push({ edge, node: neighbor, label: caption });
      }
      signal.throwIfAborted();
      draw();
      moreEdges.disabled = false;
      moreEdges.hidden = next === undefined;
      status.textContent = "";
    }
    toggle.addEventListener("change", draw);
    await fetchNeighbors();
  }

  async function selectedFromLocation() {
    const incoming = new URLSearchParams(location.search);
    const id = contentId.safeParse(incoming.get("id")).data;
    const revision = incoming.get("rev");
    const ref = id && revision ? parseKey(id + "@" + revision) : undefined;
    return ref ? graph.node(ref) : id ? graph.latest(id) : undefined;
  }

  async function fromLocation() {
    await show(await selectedFromLocation());
  }

  async function start() {
    status.textContent = t.knLoading;
    try {
      graph = await openGraph(
        new URL("/knowledge-data/manifest.json", location.href),
        host.dataset.release!,
        "test",
        host.dataset.manifestHash!,
      );
      const address = new URLSearchParams(location.search);
      const manual = currentContext();
      const selectedCurriculum = parseKey(address.get("curriculum"));
      setRegion({
        country: address.get("country") ?? manual.country,
        subdivision: address.get("subdivision") ?? manual.subdivision,
      });
      if (selectedCurriculum) await curricula(identity(selectedCurriculum));
      const selection = await selectedFromLocation();
      ready.hidden = false;
      // Render the requested revision before applying the directory's network budget.
      const render = show(selection);
      await Promise.all([
        render,
        list(true),
        paths?.saved(true),
        selectedCurriculum ? undefined : curricula(),
      ]);
    } catch (error) {
      fail(error);
    }
  }
  group.addEventListener("change", () => void list(true).catch(fail));
  more.addEventListener("click", () => void list(false).catch(fail));
  for (const filter of [country, subdivision, curriculum])
    filter.addEventListener("change", () => {
      if (filter === country) subdivision.value = "";
      if (!subdivision.reportValidity()) return;
      void (async () => {
        if (filter !== curriculum) await curricula();
        if (selected)
          history.replaceState(history.state, "", navigate(pagePath, selected));
        await list(true);
        await show(selected);
      })().catch(fail);
    });
  window.addEventListener("popstate", () => void fromLocation().catch(fail));
  void start();
}
