import { rows, type Kind, type Row } from "./model.ts";
import type { Progress } from "./progress.ts";
import type { Daily } from "./store.ts";
import { validReviewEvent } from "./review.ts";

export const backupBytesLimit = 192 * 1024 * 1024;
export const backupRowLimit = 500_000;
const encoder = new TextEncoder();
async function checksum(bytes: Uint8Array<ArrayBuffer>) {
  const data = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...data].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
type Header = {
  format: "project-everyone-progress";
  version: 1;
  exportedAt: string;
  rowCount: number;
  sha256: string;
};
const bodyHeader = (rowCount: number, sha256: string): Header => ({
  format: "project-everyone-progress",
  version: 1,
  exportedAt: new Date().toISOString(),
  rowCount,
  sha256,
});
export async function exportBackup(
  progress: Progress,
  kinds?: ReadonlySet<Kind>,
  byteLimit = backupBytesLimit,
) {
  const expanded = kinds && new Set(kinds);
  const requestedAttempts = kinds?.has("attempt") || kinds?.has("evaluation");
  if (expanded?.has("exam-result")) {
    expanded.add("exam-session");
    expanded.add("attempt");
  }
  if (expanded?.has("attempt") || expanded?.has("evaluation")) {
    expanded.add("attempt");
    expanded.add("evaluation");
  }
  if (expanded) expanded.add("tombstone");
  let bytesRead = 0;
  const snapshot = await progress.snapshot(
    expanded,
    (row) =>
      !expanded ||
      row.kind !== "review-event" ||
      expanded.has(row.outcome.kind === "self" ? "review-card" : "review-item"),
    byteLimit < backupBytesLimit
      ? (row) => {
          bytesRead += encoder.encode(JSON.stringify(row)).length + 1;
          if (bytesRead > byteLimit - 2048)
            throw new Error("Choose a narrower export scope");
        }
      : undefined,
  );
  let records = snapshot;
  if (expanded?.has("attempt") || expanded?.has("evaluation")) {
    const includesExams = expanded.has("exam-session");
    if (!includesExams || !requestedAttempts) {
      const examSessions = new Set(
        snapshot.flatMap((row) =>
          row.kind === "exam-session" ||
          (row.kind === "attempt" && row.assessment)
            ? [row.sessionId]
            : [],
        ),
      );
      records = snapshot.filter(
        (row) =>
          (row.kind !== "attempt" && row.kind !== "evaluation") ||
          examSessions.has(row.sessionId) === includesExams,
      );
    }
  }
  if (records.length > backupRowLimit)
    throw new Error("Choose a narrower export scope");
  return encodeBackup(records, byteLimit);
}

export async function encodeBackup(
  records: readonly Row[],
  byteLimit = backupBytesLimit,
) {
  if (records.length > backupRowLimit)
    throw new Error("Choose a narrower export scope");
  const body = records.map((record) => JSON.stringify(record)).join("\n");
  const bytes = encoder.encode(body);
  if (bytes.length > byteLimit - 2048)
    throw new Error("Choose a narrower export scope");
  return (
    JSON.stringify(bodyHeader(records.length, await checksum(bytes))) +
    "\n" +
    body
  );
}
export async function inspectBackup(file: Blob, signal?: AbortSignal) {
  if (file.size > backupBytesLimit)
    throw new Error("Backup exceeds the allowed upload size");
  signal?.throwIfAborted();
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const index = bytes.indexOf(10);
  if (index < 1 || index > 2048)
    throw new Error("Backup header is unavailable");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const header: unknown = JSON.parse(decoder.decode(bytes.subarray(0, index)));
  if (
    !header ||
    typeof header !== "object" ||
    Array.isArray(header) ||
    !("format" in header) ||
    header.format !== "project-everyone-progress" ||
    !("version" in header) ||
    header.version !== 1 ||
    !("rowCount" in header) ||
    typeof header.rowCount !== "number" ||
    !Number.isSafeInteger(header.rowCount) ||
    header.rowCount < 0 ||
    header.rowCount > backupRowLimit ||
    !("exportedAt" in header) ||
    typeof header.exportedAt !== "string" ||
    !Number.isFinite(Date.parse(header.exportedAt)) ||
    !("sha256" in header) ||
    typeof header.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/u.test(header.sha256) ||
    Object.keys(header).length !== 5
  )
    throw new Error("Unknown backup format or version");
  if ((await checksum(bytes.subarray(index + 1))) !== header.sha256)
    throw new Error("Backup checksum mismatch");
  const records: Row[] = [];
  const ids = new Map<string, Row>();
  let start = index + 1;
  while (start < bytes.length) {
    signal?.throwIfAborted();
    if (records.length >= header.rowCount)
      throw new Error("Unexpected records in backup");
    let end = bytes.indexOf(10, start);
    if (end < 0) end = bytes.length;
    if (end - start > 2 * 1024 * 1024)
      throw new Error("Oversized backup record");
    const row = rows.parse(
      JSON.parse(decoder.decode(bytes.subarray(start, end))),
    );
    if (ids.has(row.id)) throw new Error("Duplicate backup record ID");
    if (row.kind === "review-event" && !validReviewEvent(row))
      throw new Error("Invalid review event");
    ids.set(row.id, row);
    records.push(row);
    start = end + 1;
    if (records.length % 512 === 0)
      await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (records.length !== header.rowCount)
    throw new Error("Backup count mismatch");
  for (const row of records) {
    if (row.kind === "attempt") {
      const event = ids.get(row.resultId);
      if (
        event &&
        (event.kind !== "evaluation" ||
          event.attempt !== row.id ||
          event.sessionId !== row.sessionId)
      )
        throw new Error("Evaluation linkage mismatch");
    }
    if (row.kind === "evaluation" && row.prior) {
      const prior = ids.get(row.prior);
      if (
        prior &&
        (prior.kind !== "evaluation" ||
          prior.attempt !== row.attempt ||
          prior.at > row.at ||
          prior.id === row.id)
      )
        throw new Error("Evaluation history mismatch");
    }
  }
  const counts: Partial<Record<Kind, number>> = {};
  for (const row of records) counts[row.kind] = (counts[row.kind] ?? 0) + 1;
  return { header: header as Header, records, counts };
}
export function csvField(raw: unknown) {
  let value = String(raw ?? "");
  const leading = Array.from(value.normalize("NFKC")).find((character) => {
    const code = character.codePointAt(0)!;
    return code > 32 && code !== 127 && code !== 8203 && code !== 65279;
  });
  if (
    (leading !== undefined && "=+-@".includes(leading)) ||
    ["\t", "\r", "\n"].includes(value.charAt(0))
  )
    value = "'" + value;
  return '"' + value.replaceAll('"', '""') + '"';
}
export function statisticsCsv(
  data: Daily[],
  headings: readonly string[] = [
    "Date",
    "Active minutes",
    "Attempts",
    "Completed",
    "Correct",
    "Partially correct",
    "Unscored",
  ],
) {
  const lines = [
    headings,
    ...data.map(({ day, counts }) => [
      day,
      (counts.milliseconds / 60_000).toFixed(2),
      counts.attempts,
      counts.completed,
      counts.correct,
      counts.partial,
      counts.unscored,
    ]),
  ];
  return (
    "\uFEFF" + lines.map((line) => line.map(csvField).join(",")).join("\r\n")
  );
}
