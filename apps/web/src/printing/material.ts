import {
  bankBytes,
  bankData,
  locateReview,
} from "../assessment/bank-client.ts";
import {
  keyText,
  type Locator,
  type Prompt,
  type QuestionRow,
  type BankCatalog,
} from "../../../../packages/assessment-engine/src/contracts.ts";
import { sha256Hex } from "../../../../packages/assessment-engine/src/random.ts";
import type { PrintUnit } from "../../../../packages/planning-engine/src/printing.ts";
import type { PrintLabels } from "./labels.ts";

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  content?: string,
) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  return node;
}

export async function printAsset(path: string, file?: Locator) {
  if (
    file
      ? file.path !== path ||
        !/^[a-f0-9]{64}$/u.test(file.sha256) ||
        !Number.isSafeInteger(file.bytes)
      : path !== "/print-data/catalog.json"
  )
    throw new Error("Invalid print locator");
  const limit = file?.bytes ?? 512 * 1024;
  if (
    limit < 1 ||
    limit > 2 * 1024 * 1024 ||
    !/^\/(?:print-data\/(?:catalog|[1-9]\d*)\.json|en\/(?:courses\/[a-z0-9-]+\/units\/[a-z0-9-]+|concepts\/[a-z0-9-]+)\/revisions\/[1-9]\d*\/)$/u.test(
      path,
    )
  )
    throw new Error("Unknown print asset");
  const response = await fetch(path, {
    credentials: "omit",
    redirect: "error",
  });
  if (!response.ok || !response.body)
    throw new Error("Print asset unavailable");
  const reader = response.body.getReader();
  const bytes = new Uint8Array(limit);
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (total + value.byteLength > limit)
        throw new Error("Oversized print asset");
      bytes.set(value, total);
      total += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (
    file &&
    (total !== file.bytes || (await sha256Hex(bytes)) !== file.sha256)
  )
    throw new Error("Print asset digest mismatch");
  return new TextDecoder("utf-8", { fatal: true }).decode(
    bytes.subarray(0, total),
  );
}

const template = (html: string) => {
  const inert = element("template");
  inert.innerHTML = html;
  return inert.content;
};
const htmlTags = new Set(
  "a article aside b bdi blockquote br caption cite code dd div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img kbd li ol p pre q rp rt ruby s samp section small span strong sub sup table tbody td th thead time tr u ul var wbr".split(
    " ",
  ),
);
const mathTags = new Set(
  "math mfrac mi mn mo mrow msqrt mroot msub msup msubsup munder mover munderover mtext mtable mtr mtd mspace mstyle mfenced".split(
    " ",
  ),
);
const svgTags = new Set(
  "svg circle ellipse g line path polygon polyline rect text title desc".split(
    " ",
  ),
);
const discard = new Set(
  "audio button embed form iframe input link object script select source style video template foreignObject".split(
    " ",
  ),
);

function copy(source: Node, includeHidden = false): Node | undefined {
  if (source.nodeType === Node.TEXT_NODE)
    return document.createTextNode(source.textContent ?? "");
  if (
    !(source instanceof Element) ||
    discard.has(source.localName) ||
    (!includeHidden && source.hasAttribute("hidden")) ||
    source.classList.contains("ds-no-print")
  )
    return;
  const tag = source.localName;
  const math = source.namespaceURI === "http://www.w3.org/1998/Math/MathML";
  const svg = source.namespaceURI === "http://www.w3.org/2000/svg";
  if (svg && !svgTags.has(tag)) return;
  const allowed = svg || (math ? mathTags.has(tag) : htmlTags.has(tag));
  const clone = allowed
    ? document.createElementNS(
        math || svg ? source.namespaceURI : "http://www.w3.org/1999/xhtml",
        tag,
      )
    : document.createDocumentFragment();
  if (clone instanceof Element) {
    for (const attribute of [
      "lang",
      "dir",
      "alt",
      "colspan",
      "rowspan",
      "scope",
      "display",
      "aria-label",
    ])
      if (source.hasAttribute(attribute))
        clone.setAttribute(attribute, source.getAttribute(attribute)!);
    if (svg)
      for (const name of [
        "viewBox",
        "width",
        "height",
        "d",
        "points",
        "x",
        "y",
        "x1",
        "x2",
        "y1",
        "y2",
        "cx",
        "cy",
        "r",
        "rx",
        "ry",
        "stroke-width",
        "font-size",
        "text-anchor",
        "fill",
        "stroke",
        "role",
      ]) {
        const value = source.getAttribute(name);
        if (value && /^[a-z0-9# .,+-]+$/iu.test(value))
          clone.setAttribute(name, value);
      }
    if (tag === "img") {
      const src = source.getAttribute("src") ?? "";
      if (
        !/^\/learning-media\/[a-z0-9_.-]+\.(?:png|jpeg|jpg|webp|avif)$/iu.test(
          src,
        )
      )
        return source.getAttribute("alt")
          ? element("span", source.getAttribute("alt")!)
          : undefined;
      clone.setAttribute("src", src);
    }
    if (tag === "a") {
      const href = source.getAttribute("href") ?? "";
      if (/^\/(?!\/)[a-z0-9/%.?=&_:@+-]*$/iu.test(href))
        clone.setAttribute("href", href);
      else if (/^https:\/\/[\w.-]+\//iu.test(href))
        clone.append(document.createTextNode(href + " · "));
    }
  }
  for (const child of source.childNodes) {
    const item = copy(child);
    if (item) clone.appendChild(item);
  }
  return clone;
}

function append(
  destination: HTMLElement,
  item: Node | null,
  includeHidden = false,
) {
  if (!item) return;
  const node = copy(item, includeHidden);
  if (node) destination.append(node);
}

type BookOptions = {
  language: string;
  depth: string;
  examples: boolean;
  resources: boolean;
  figures: boolean;
};
export async function chapter(
  entry: PrintUnit,
  options: BookOptions,
  l: PrintLabels,
) {
  const parsed = template(await printAsset(entry.file.path, entry.file));
  const article = parsed.querySelector<HTMLElement>("[data-reader-content]");
  if (
    !article ||
    keyText(JSON.parse(article.dataset.readerContent!)) !== keyText(entry.key)
  )
    throw new Error("Chapter revision mismatch");
  if (
    entry.kind === "unit" &&
    keyText(JSON.parse(article.dataset.readerCourse!)) !== keyText(entry.course)
  )
    throw new Error("Course revision mismatch");
  const section = element("section");
  section.className = "print-chapter";
  const title = element("h2", entry.title);
  title.lang = entry.locale;
  section.append(
    title,
    element(
      "p",
      `${keyText(entry.key)} · ${keyText(entry.course)}${entry.level === undefined ? "" : ` · LEVEL ${entry.level}`}`,
    ),
  );
  let materialCount = 0;
  for (const material of article.querySelectorAll<HTMLElement>(
    "[data-reader-material]",
  )) {
    if (
      options.depth &&
      material.dataset.explanationLevel &&
      material.dataset.explanationLevel !== options.depth
    )
      continue;
    if (!options.examples && material.dataset.printKind === "example") continue;
    const variants = [
      ...material.querySelectorAll<HTMLElement>("[data-reader-variant]"),
    ];
    const desired = variants.find(
      (item) => item.dataset.readerVariant === options.language,
    );
    const original = variants.find(
      (item) => item.dataset.readerVariant === material.dataset.readerOriginal,
    );
    const content = desired ?? original;
    const heading = element(
      "h3",
      content?.dataset.readerTitle ??
        material.querySelector("h2")?.textContent?.trim(),
    );
    heading.lang = content?.lang ?? entry.locale;
    if (heading.textContent !== title.textContent) section.append(heading);
    if (options.language && !desired && original)
      section.append(
        element("p", `${l.fallback} · ${original.lang} · ${l.pending}`),
      );
    append(section, material.querySelector(".lr-region"));
    if (content) {
      append(section, content, true);
      materialCount++;
    } else append(section, material.querySelector('[role="status"]'));
  }
  if (!materialCount) section.append(element("p", l.unavailable));
  if (options.figures)
    for (const graphic of article.querySelectorAll(":scope > figure"))
      append(section, graphic);
  else
    section
      .querySelectorAll("figure, img, table, math")
      .forEach((node) => node.remove());
  if (options.resources) {
    const references = article.querySelector<HTMLElement>(".lr-references");
    append(section, references);
    const exact = JSON.parse(
      references?.dataset.printExercises ?? "[]",
    ) as string[];
    if (exact.length) {
      const bank = await printBank().catch(() => undefined);
      for (const id of exact) {
        const match =
          bank &&
          (await locateReview(bank, id.split("@")[0]!).catch(() => undefined));
        if (match?.fixed && keyText(match.fixed.key) === id) {
          const exercise = await studentQuestion(
            match.fixed,
            options.language,
            l,
          ).catch(() => undefined);
          if (exercise)
            section.append(
              element("h3", match.fixed.title),
              element("p", id),
              exercise,
            );
        }
      }
    }
  }
  append(section, article.querySelector("#sources"));
  return section;
}

let bankIndex: Promise<BankCatalog> | undefined;
function printBank() {
  return (bankIndex ??= bankData<BankCatalog>().catch((error) => {
    bankIndex = undefined;
    throw error;
  }));
}

export async function studentQuestion(
  row: QuestionRow,
  language: string,
  l: PrintLabels,
) {
  if (!row.fragment) throw new Error("No approved prompt");
  const source = template(
    await bankBytes(row.fragment),
  ).querySelector<HTMLElement>("[data-bank-fragment]");
  if (source?.dataset.bankFragment !== keyText(row.key))
    throw new Error("Question revision mismatch");
  const variants = [
    ...source.querySelectorAll<HTMLElement>("[data-bank-variant]"),
  ];
  const matched = variants.find((item) => item.lang === language);
  const variant =
    matched ?? variants.find((item) => item.lang === row.facets.locale);
  if (!variant) throw new Error("Prompt unavailable");
  const prompt = JSON.parse(variant.dataset.bankVariant!) as Prompt;
  if (keyText(prompt.key) !== keyText(row.key))
    throw new Error("Prompt revision mismatch");
  const block = element("div");
  if (language && !matched)
    block.append(
      element("p", `${l.fallback} · ${prompt.locale} · ${l.pending}`),
    );
  for (const item of source.children)
    if (!item.hasAttribute("data-bank-variant") || item === variant)
      append(block, item);
  if (prompt.choices?.length) {
    const options = element("ol");
    options.type = "A";
    options.className = "print-options";
    for (const choice of prompt.choices)
      options.append(element("li", choice.text));
    block.append(options);
  }
  if (prompt.fields?.length) {
    const fields = element("ul");
    for (const field of prompt.fields)
      fields.append(element("li", `${field.text} ____________________`));
    block.append(fields);
  }
  if (prompt.categories?.length)
    block.append(
      element("p", prompt.categories.map((item) => item.text).join(" / ")),
    );
  if (prompt.unitLabel) block.append(element("p", prompt.unitLabel));
  const space = element("div");
  space.className = "print-answer-space";
  space.setAttribute("aria-label", l.answerSpace);
  block.append(space);
  return block;
}

export async function studyAnswer(
  row: QuestionRow,
  allowed: boolean,
  l: PrintLabels,
  language = "",
) {
  if (!allowed || !row.gradingAssets?.study) return element("p", l.noKey);
  const translation = row.gradingAssets.feedbackVariants?.[language];
  const parsed = template(
    await bankBytes(translation?.file ?? row.gradingAssets.feedback),
  );
  const source = parsed.querySelector<HTMLElement>("[data-gr-feedback]");
  if (
    source?.dataset.grFeedback !== keyText(row.key) ||
    !source.dataset.grAnswer ||
    !source.dataset.grExplanation ||
    (translation &&
      (source.lang !== language ||
        source.dataset.grTranslation !== keyText(translation.translation)))
  )
    throw new Error("Answer revision mismatch");
  const result = element("div");
  if (language && source.lang !== language)
    result.append(element("p", `${l.fallback} · ${source.lang}`));
  result.append(
    element(
      "p",
      [
        source.dataset.grAnswer,
        source.dataset.grExplanation,
        source.dataset.grRubric,
        source.dataset.grTranslation,
        source.dataset.grRubricTranslation,
      ]
        .filter(Boolean)
        .join(" · "),
    ),
  );
  append(result, source);
  return result;
}
