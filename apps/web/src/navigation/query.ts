import { levelLabel, levels } from "./levels.ts";

export const pageSize = 6;
export const maxQueryLength = 120;
export const kindLabels = {
  subject: "학문 분야",
  topic: "세부 학문",
  course: "학습 과정",
} as const;
export interface Entry {
  title: string;
  intro: string;
  href: string;
  kind: keyof typeof kindLabels;
  subject: string;
  subjectName: string;
  topic?: string;
  topicName?: string;
  level?: number;
  keywords: string[];
}

export interface Query {
  q: string;
  subject: string;
  topic: string;
  level: string;
  sort: string;
  page: number;
}

export function shortenQuery(value: string) {
  const points = Array.from(value.trim().slice(0, maxQueryLength * 2 + 2));
  return {
    value: points.slice(0, maxQueryLength).join(""),
    truncated: points.length > maxQueryLength,
  };
}

export function normalizeQuery(value: string) {
  return value.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
}

export function readQuery(
  params: URLSearchParams,
  entries: Entry[],
  defaultPage = 1,
  options?: {
    subjects: string[];
    topics: { topic: string; subject: string }[];
  },
) {
  const q = shortenQuery(params.get("q") ?? "");
  const subject = params.get("subject") ?? "";
  const topic = params.get("topic") ?? "";
  const level = params.get("level") ?? "";
  const sort = params.get("sort") ?? "";
  const page = params.get("page") ?? "";
  const validSubject =
    (options?.subjects.includes(subject) ??
    entries.some((entry) => entry.subject === subject))
      ? subject
      : "";
  const validTopic = (options?.topics ?? entries).some(
    (entry) =>
      entry.topic === topic &&
      (!validSubject || entry.subject === validSubject),
  )
    ? topic
    : "";
  const filters: Query = {
    q: q.value,
    subject: validSubject,
    topic: validTopic,
    level: /^[0-9]$/.test(level) ? level : "",
    sort: sort === "name" || sort === "level" ? sort : "",
    page: /^[1-9][0-9]{0,5}$/.test(page) ? Number(page) : defaultPage,
  };
  const invalid =
    filters.subject !== subject ||
    filters.topic !== topic ||
    filters.level !== level ||
    filters.sort !== sort ||
    (page !== "" && String(filters.page) !== page);
  return { filters, truncated: q.truncated, invalid };
}

export function selectEntries(entries: Entry[], query: Query) {
  const words = normalizeQuery(query.q).split(" ").filter(Boolean);
  const matches = entries.filter((item) => {
    if (query.subject && item.subject !== query.subject) return false;
    if (query.topic && item.topic !== query.topic) return false;
    if (query.level && item.level !== Number(query.level)) return false;
    const content = normalizeQuery(
      [
        item.title,
        item.intro,
        item.subjectName,
        item.topicName,
        kindLabels[item.kind],
        item.level === undefined ? "" : levelLabel(item.level),
        ...item.keywords,
      ].join(" "),
    );
    return words.every((word) => content.includes(word));
  });
  if (query.sort === "level")
    matches.sort(
      (a, b) => (a.level ?? levels.length) - (b.level ?? levels.length),
    );
  if (query.sort === "name")
    matches.sort((a, b) => a.title.localeCompare(b.title, "ko"));
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const page = Math.min(query.page, pages);
  return {
    total: matches.length,
    pages,
    page,
    items: matches.slice((page - 1) * pageSize, page * pageSize),
  };
}

export function queryUrl(path: string, values: Query) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value && !(key === "page" && value === 1))
      params.set(key, String(value));
  }
  const suffix = params.toString();
  return suffix ? path + "?" + suffix : path;
}

export function itemMeta(item: Entry) {
  return [
    kindLabels[item.kind],
    item.subjectName,
    item.topicName,
    item.level === undefined ? null : levelLabel(item.level),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function itemLabel(item: Entry) {
  return item.kind === "course" ? "개설 준비" : kindLabels[item.kind];
}

export function entryIsSafe(input: unknown): input is Entry {
  if (typeof input !== "object" || input === null) return false;
  const item = input as Record<string, unknown>;
  return (
    typeof item.title === "string" &&
    typeof item.intro === "string" &&
    typeof item.href === "string" &&
    isCatalogPath(item.href) &&
    (item.kind === "course" ||
      item.kind === "subject" ||
      item.kind === "topic") &&
    typeof item.subject === "string" &&
    typeof item.subjectName === "string" &&
    (item.topic === undefined || typeof item.topic === "string") &&
    (item.topicName === undefined || typeof item.topicName === "string") &&
    (item.level === undefined ||
      (typeof item.level === "number" &&
        Number.isInteger(item.level) &&
        item.level >= 0 &&
        item.level < levels.length)) &&
    Array.isArray(item.keywords) &&
    item.keywords.every((keyword) => typeof keyword === "string")
  );
}

function isCatalogPath(path: string) {
  const [, section, slug, topic, end] = path.split("/");
  if (
    !path.startsWith("/") ||
    !path.endsWith("/") ||
    !slug ||
    (section !== "subjects" && section !== "courses")
  )
    return false;
  if (
    topic
      ? section !== "subjects" || end !== "" || path.split("/").length !== 5
      : path.split("/").length !== 4
  )
    return false;
  try {
    return [slug, ...(topic ? [topic] : [])].every((segment) => {
      const decoded = decodeURIComponent(segment);
      return (
        /^[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:-[\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*$/u.test(
          decoded,
        ) && encodeURIComponent(decoded) === segment
      );
    });
  } catch {
    return false;
  }
}
