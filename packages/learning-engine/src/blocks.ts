import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { typesetFormula } from "./math.ts";
import { httpsUrl } from "../../content-schema/src/model.ts";

type Ast = {
  type: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: Ast[];
  value?: string;
  identifier?: string;
  label?: string | null;
  title?: string | null;
  url?: string;
  depth?: number;
  lang?: string | null;
  alt?: string | null;
  ordered?: boolean | null;
  start?: number | null;
  checked?: boolean | null;
};

// The renderer accepts only these tags and creates links separately.
export type BlockTag =
  | "p"
  | "h3"
  | "h4"
  | "h5"
  | "h6"
  | "strong"
  | "em"
  | "del"
  | "ul"
  | "ol"
  | "li"
  | "blockquote"
  | "code"
  | "tr"
  | "td"
  | "th";
export type Block =
  | { type: "text"; value: string }
  | {
      type: "element";
      tag: BlockTag;
      nodes: Block[];
      id?: string;
      start?: number;
    }
  | { type: "link"; url?: string; nodes: Block[] }
  | {
      type: "code" | "formula";
      value: string;
      language?: string;
      inline?: boolean;
    }
  | { type: "ruby"; base: string; reading: string }
  | { type: "media"; alt: string }
  | { type: "table"; rows: Block[][] }
  | { type: "rule" | "break" }
  | { type: "unsupported"; literal?: string };
const parser = unified().use(remarkParse).use(remarkGfm);
const headingId = (prefix: string, text: string) =>
  prefix +
  "-" +
  text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

export function safeReference(value: string) {
  if (
    value.trim() !== value ||
    !/^https:\/\//i.test(value) ||
    value.includes("\\")
  )
    return undefined;
  return httpsUrl.safeParse(value).success ? value : undefined;
}

const plain = (node: Ast): string =>
  node.value ?? node.children?.map(plain).join("") ?? "";
// A single step already lives inside an ordered list. Preserve a leading
// arithmetic sign instead of turning it into an invisible Markdown bullet.
export function renderFeedbackStep(value: string, prefix: string) {
  const source =
    /^[+-][ \t]/u.test(value) && !/[\r\n]/u.test(value) ? "\\" + value : value;
  return renderBlocks(source, "markdown", prefix).blocks;
}
export function renderBlocks(source: string, format: unknown, prefix: string) {
  const toc: { id: string; title: string }[] = [];
  if (!source.trim()) return { blocks: [] as Block[], toc };
  if (format !== "markdown") {
    return {
      blocks: source.split(/\r?\n(?:[\t ]*\r?\n)+/u).map((value): Block => ({
        type: "element",
        tag: "p",
        nodes: [{ type: "text", value }],
      })),
      toc,
    };
  }
  const normalized = source.replaceAll("\r\n", "\n");
  const ast: Ast = parser.parse(normalized);
  const headings = ["h3", "h4", "h5", "h6"] as const;
  const anchors = new Map<
    Ast,
    { id: string; tag: (typeof headings)[number] }
  >();
  const definitions = new Map<string, string>();
  const known = new Set<string>();
  const depths: number[] = [];
  for (const node of ast.children ?? []) {
    if (node.type === "definition" && node.identifier && node.url)
      definitions.set(node.identifier, node.url);
    if (node.type !== "heading") continue;
    const title = plain(node);
    const base = title ? headingId(prefix, title) : prefix + "-heading";
    let id = base;
    for (let count = 2; known.has(id); count++) id = base + "-" + count;
    const depth = node.depth ?? 1;
    while (depths.length && depths.at(-1)! >= depth) depths.pop();
    const tag = headings[Math.min(depths.length, headings.length - 1)]!;
    depths.push(depth);
    anchors.set(node, { id, tag });
    known.add(id);
    toc.push({ id, title });
  }
  function linkTo(url?: string) {
    if (!url?.startsWith("#")) return url ? safeReference(url) : undefined;
    const id = headingId(prefix, url.slice(1));
    return known.has(id) ? "#" + encodeURIComponent(id) : undefined;
  }
  function decode(node: Ast, depth = 0): Block[] {
    if (depth > 20) return [{ type: "unsupported" }];
    const children = () =>
      node.children?.flatMap((item) => decode(item, depth + 1)) ?? [];
    const element = (tag: BlockTag): Block[] => [
      { type: "element", tag, nodes: children() },
    ];
    switch (node.type) {
      case "text":
        return [{ type: "text", value: node.value ?? "" }];
      case "paragraph":
        return element("p");
      case "emphasis":
        return element("em");
      case "strong":
        return element("strong");
      case "delete": {
        // GFM can pair the range marks in “0~1권, 2~4권”. Only restore
        // single delimiters between digits. Keep real markup and code intact.
        const rangeAt = (i: number) =>
          /\p{Nd}~\p{Nd}/u.test(normalized.slice(i - 1, i + 2));
        if (
          node.position?.start.offset !== undefined &&
          node.position.end.offset !== undefined &&
          rangeAt(node.position.start.offset) &&
          rangeAt(node.position.end.offset - 1)
        )
          return [
            { type: "text", value: "~" },
            ...children(),
            { type: "text", value: "~" },
          ];
        return element("del");
      }
      case "blockquote":
        return element("blockquote");
      case "heading": {
        const anchor = anchors.get(node);
        return [
          {
            type: "element",
            tag: anchor?.tag ?? "h3",
            id: anchor?.id,
            nodes: children(),
          },
        ];
      }
      case "list":
        return [
          {
            type: "element",
            tag: node.ordered ? "ol" : "ul",
            start: node.start ?? undefined,
            nodes: children(),
          },
        ];
      case "listItem": {
        const marker: Block[] =
          typeof node.checked === "boolean"
            ? [{ type: "text", value: node.checked ? "[x] " : "[ ] " }]
            : [];
        return [
          { type: "element", tag: "li", nodes: [...marker, ...children()] },
        ];
      }
      case "code":
        return [
          {
            type: node.lang === "math" ? "formula" : "code",
            value: node.value ?? "",
            language: node.lang ?? undefined,
          },
        ];
      case "inlineCode": {
        if (node.value?.startsWith("math:")) {
          return [
            { type: "formula", value: node.value.slice(5), inline: true },
          ];
        }
        const ruby = /^ruby:([^|<>]{1,80})\|([^|<>]{1,120})$/u.exec(
          node.value ?? "",
        );
        if (ruby) return [{ type: "ruby", base: ruby[1]!, reading: ruby[2]! }];
        return [
          {
            type: "element",
            tag: "code",
            nodes: [{ type: "text", value: node.value ?? "" }],
          },
        ];
      }
      case "link":
        return [{ type: "link", url: linkTo(node.url), nodes: children() }];
      case "linkReference":
        return [
          {
            type: "link",
            url: linkTo(definitions.get(node.identifier ?? "")),
            nodes: children(),
          },
        ];
      case "image":
      case "imageReference":
        return [{ type: "media", alt: node.alt ?? "" }];
      case "table":
        return [
          {
            type: "table",
            rows: (node.children ?? []).map((row, index) =>
              (row.children ?? []).map((cell): Block => ({
                type: "element",
                tag: index === 0 ? "th" : "td",
                nodes:
                  cell.children?.flatMap((item) => decode(item, depth + 1)) ??
                  [],
              })),
            ),
          },
        ];
      case "definition":
        return [];
      case "thematicBreak":
        return [{ type: "rule" }];
      case "break":
        return [{ type: "break" }];
      case "html":
        return [{ type: "unsupported", literal: node.value }];
      default:
        return [{ type: "unsupported", literal: node.label ?? plain(node) }];
    }
  }
  return { blocks: (ast.children ?? []).flatMap((node) => decode(node)), toc };
}

export function hasInvalidFormula(source: string) {
  const blocks = renderBlocks(source, "markdown", "validation").blocks;
  const invalid = (block: Block): boolean => {
    if (block.type === "formula")
      return typesetFormula(block.value, !block.inline) === undefined;
    if (block.type === "table")
      return block.rows.some((row) => row.some(invalid));
    return "nodes" in block && block.nodes.some(invalid);
  };
  return blocks.some(invalid);
}
