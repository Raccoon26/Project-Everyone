import { z } from "zod";
import { rowId, rows, type Kind, type Row } from "./model.ts";
import {
  backupRevisionKey,
  canonicalBackupRecord,
  restoreRows,
  restoreWork,
  type Progress,
} from "./progress.ts";
import { Conflict } from "./store.ts";

const magic = "PEBA2\n";
const headerBytes = magic.length + 12 + 1;
const chunkBytes = 2 * 1024 * 1024;
const maxManifestBytes = 8 * 1024 * 1024;
const maxFileBytes = 8 * 1024 ** 3;
const chunkRows = 256;
const maxChunks = 16_384;
const exportWork = "export:";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const hex = z.string().regex(/^[0-9a-f]{64}$/u);
const scopes = ["all", "learning", "review", "planning", "personal"] as const;
export type ArchiveScope = (typeof scopes)[number];
const learning: Kind[] = [
  "event",
  "session",
  "reading",
  "attempt",
  "evaluation",
  "draft",
  "exam-session",
  "exam-result",
  "diagnostic-level",
];
const scoped: Record<Exclude<ArchiveScope, "all">, readonly Kind[]> = {
  learning,
  review: [
    ...learning,
    "review-card",
    "review-item",
    "review-event",
    "review-deck",
    "review-settings",
    "review-run",
  ],
  planning: [
    ...learning,
    "study-plan",
    "study-task",
    "plan-event",
    "learning-path",
    "learning-path-revision",
  ],
  personal: ["bookmark", "note", "goal"],
};
const included = (scope: ArchiveScope, kind: Kind) =>
  scope === "all" ||
  kind === "profile" ||
  kind === "tombstone" ||
  scoped[scope].includes(kind);
const chunk = z.strictObject({
  index: z
    .number()
    .int()
    .min(0)
    .max(maxChunks - 1),
  rows: z.number().int().min(1).max(chunkRows),
  bytes: z.number().int().min(1).max(chunkBytes),
  first: rowId,
  last: rowId,
  sha256: hex,
});
const manifestBody = z.strictObject({
  format: z.literal("project-everyone-backup"),
  version: z.literal(2),
  schema: z.literal(1),
  id: z.uuid(),
  created: z.iso.datetime(),
  scope: z.enum(scopes),
  rows: z
    .number()
    .int()
    .min(0)
    .max(maxChunks * chunkRows),
  chunks: z.array(chunk).max(maxChunks),
});
const manifestSchema = manifestBody.extend({ sha256: hex });
type Chunk = z.infer<typeof chunk>;
export type ArchiveManifest = z.infer<typeof manifestSchema>;
type ExportJob = {
  id: string;
  created: string;
  scope: ArchiveScope;
  revision: string | undefined;
  cursor?: string;
  chunks: Chunk[];
  rows: number;
  bytes: number;
  manifest?: ArchiveManifest;
};
type RestoreJob = { identity: string; next: number; rows: number };
export type ArchiveProgress = (update: {
  rows: number;
  bytes: number;
  total?: number;
}) => void;
const bodyOf = ({
  format,
  version,
  schema,
  id,
  created,
  scope,
  rows,
  chunks,
}: ArchiveManifest) => ({
  format,
  version,
  schema,
  id,
  created,
  scope,
  rows,
  chunks,
});
const keyFor = (index: number) =>
  exportWork + "part:" + index.toString().padStart(5, "0");
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function hash(data: Uint8Array<ArrayBuffer>) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
    (value) => value.toString(16).padStart(2, "0"),
  ).join("");
}
const manifestHash = (value: Omit<ArchiveManifest, "sha256">) =>
  hash(encoder.encode(JSON.stringify(value)));

export function pendingArchive(progress: Progress) {
  return progress.store.transaction(false, (tx) =>
    tx.backup.get<ExportJob>(exportWork + "job"),
  );
}
export function discardArchive(
  progress: Progress,
  direction: "export" | "restore",
) {
  return progress.store.transaction(true, (tx) =>
    tx.backup.clear(direction === "export" ? exportWork : restoreWork),
  );
}

export async function prepareArchive(
  progress: Progress,
  scope: ArchiveScope,
  signal?: AbortSignal,
  onProgress?: ArchiveProgress,
) {
  let job = await progress.store.transaction(true, async (tx) => {
    const current = await tx.backup.get<ExportJob>(exportWork + "job");
    if (current) {
      if (current.scope !== scope)
        throw new Conflict(
          "Discard the existing backup before changing its scope",
        );
      return current;
    }
    const fresh: ExportJob = {
      id: crypto.randomUUID(),
      created: new Date().toISOString(),
      scope,
      revision: await tx.meta<string>(backupRevisionKey),
      chunks: [],
      rows: 0,
      bytes: 0,
    };
    await tx.backup.put(exportWork + "job", fresh);
    return fresh;
  });
  if (job.manifest) return job.manifest;
  onProgress?.({ rows: job.rows, bytes: job.bytes });
  let scanned = 0;
  // ID-ordered pages keep resume stable and let the reader reject duplicates across chunks.
  for (;;) {
    signal?.throwIfAborted();
    const expected = job;
    const page = await progress.store.transaction(false, async (tx) => {
      if ((await tx.meta(backupRevisionKey)) !== expected.revision)
        throw new Conflict("Study records changed. Start a new backup");
      return tx.pageRows(expected.cursor, chunkRows, chunkBytes);
    });
    if (!page.length) break;
    const lines: Uint8Array<ArrayBuffer>[] = [];
    let bytes = 0,
      cursor = expected.cursor,
      first: string | undefined,
      last: string | undefined;
    for (const row of page) {
      const include = included(scope, row.kind);
      if (include) {
        const line = encoder.encode(canonicalBackupRecord(row) + "\n");
        if (line.length > chunkBytes)
          throw new Error("Backup record exceeds the chunk limit");
        if (bytes + line.length > chunkBytes) break;
        first ??= row.id;
        last = row.id;
        bytes += line.length;
        lines.push(line);
      }
      cursor = row.id;
    }
    let next: Chunk | undefined;
    let payload: Uint8Array<ArrayBuffer> | undefined;
    if (lines.length) {
      if (
        expected.chunks.length >= maxChunks ||
        expected.bytes + bytes > maxFileBytes - maxManifestBytes - headerBytes
      )
        throw new Error("Backup archive exceeds its file limit");
      payload = new Uint8Array(bytes);
      let offset = 0;
      for (const line of lines) {
        payload.set(line, offset);
        offset += line.length;
      }
      next = {
        index: expected.chunks.length,
        rows: lines.length,
        bytes,
        first: first!,
        last: last!,
        sha256: await hash(payload),
      };
    }
    signal?.throwIfAborted();
    job = await progress.store.transaction(true, async (tx) => {
      const current = await tx.backup.get<ExportJob>(exportWork + "job");
      if (
        !current ||
        current.id !== expected.id ||
        current.cursor !== expected.cursor ||
        current.manifest ||
        (await tx.meta(backupRevisionKey)) !== expected.revision
      )
        throw new Conflict("The backup source or checkpoint changed");
      if (next) await tx.backup.put(keyFor(next.index), payload!.buffer);
      const updated = {
        ...current,
        cursor,
        rows: current.rows + (next?.rows ?? 0),
        bytes: current.bytes + bytes,
        chunks: next ? [...current.chunks, next] : current.chunks,
      };
      await tx.backup.put(exportWork + "job", updated);
      return updated;
    });
    onProgress?.({ rows: job.rows, bytes: job.bytes });
    if (++scanned % 4 === 0) await pause();
  }
  const canonical = manifestBody.parse({
    format: "project-everyone-backup",
    version: 2,
    schema: 1,
    id: job.id,
    created: job.created,
    scope,
    rows: job.rows,
    chunks: job.chunks,
  });
  const manifest = { ...canonical, sha256: await manifestHash(canonical) };
  signal?.throwIfAborted();
  await progress.store.transaction(true, async (tx) => {
    const current = await tx.backup.get<ExportJob>(exportWork + "job");
    if (
      !current ||
      current.id !== job.id ||
      current.cursor !== job.cursor ||
      (await tx.meta(backupRevisionKey)) !== job.revision
    )
      throw new Conflict("The backup source or checkpoint changed");
    await tx.backup.put(exportWork + "job", { ...current, manifest });
  });
  return manifest;
}

export async function* archiveParts(
  progress: Progress,
  manifest: ArchiveManifest,
  signal?: AbortSignal,
) {
  const data = encoder.encode(JSON.stringify(manifest));
  if (data.length > maxManifestBytes)
    throw new Error("Backup manifest exceeds its file limit");
  yield new Blob([magic + String(data.length).padStart(12, "0") + "\n", data]);
  for (const part of manifest.chunks) {
    signal?.throwIfAborted();
    const payload = await progress.store.transaction(false, async (tx) => {
      if (
        (await tx.backup.get<ExportJob>(exportWork + "job"))?.manifest
          ?.sha256 !== manifest.sha256
      )
        throw new Conflict("The prepared backup changed");
      return tx.backup.get<ArrayBuffer>(keyFor(part.index));
    });
    if (
      !payload ||
      payload.byteLength !== part.bytes ||
      (await hash(new Uint8Array(payload))) !== part.sha256
    )
      throw new Error(
        "Prepared chunk is missing or damaged: " + (part.index + 1),
      );
    yield new Blob([payload]);
  }
}

export async function readArchive(file: Blob) {
  if (file.size < headerBytes || file.size > maxFileBytes)
    throw new Error("Invalid backup file size");
  const header = decoder.decode(await file.slice(0, headerBytes).arrayBuffer());
  if (!/^PEBA2\n\d{12}\n$/u.test(header))
    throw new Error("Unknown backup format");
  const manifestBytes = Number(header.slice(magic.length, -1));
  const offset = headerBytes + manifestBytes;
  if (
    manifestBytes < 2 ||
    manifestBytes > maxManifestBytes ||
    offset > file.size
  )
    throw new Error("Invalid backup manifest size");
  const manifest = manifestSchema.parse(
    JSON.parse(
      decoder.decode(await file.slice(headerBytes, offset).arrayBuffer()),
    ),
  );
  if (manifest.sha256 !== (await manifestHash(bodyOf(manifest))))
    throw new Error("Backup manifest checksum mismatch");
  let count = 0,
    bytes = offset,
    last: string | undefined;
  for (const [index, part] of manifest.chunks.entries()) {
    if (
      part.index !== index ||
      part.first > part.last ||
      (last !== undefined && part.first <= last)
    )
      throw new Error("Duplicate or unordered backup chunk: " + (index + 1));
    last = part.last;
    count += part.rows;
    bytes += part.bytes;
  }
  if (count !== manifest.rows || bytes !== file.size)
    throw new Error("Backup size or record count mismatch");
  return { manifest, offset };
}

export async function stageArchive(
  progress: Progress,
  file: Blob,
  signal?: AbortSignal,
  onProgress?: ArchiveProgress,
) {
  const { manifest, offset } = await readArchive(file);
  signal?.throwIfAborted();
  let job = await progress.store.transaction(true, async (tx) => {
    const saved = await tx.backup.get<RestoreJob>(restoreWork + "job");
    if (saved) {
      if (saved.identity !== manifest.sha256)
        throw new Conflict(
          "Select the same backup to resume or discard the staged backup",
        );
      return saved;
    }
    const start = { identity: manifest.sha256, next: 0, rows: 0 };
    await tx.backup.put(restoreWork + "job", start);
    return start;
  });
  let position =
    offset +
    manifest.chunks
      .slice(0, job.next)
      .reduce((total, part) => total + part.bytes, 0);
  onProgress?.({ rows: job.rows, bytes: position, total: manifest.rows });
  for (const part of manifest.chunks.slice(job.next)) {
    signal?.throwIfAborted();
    const data = new Uint8Array(
      await file.slice(position, position + part.bytes).arrayBuffer(),
    );
    if ((await hash(data)) !== part.sha256)
      throw new Error("Backup chunk checksum mismatch: " + (part.index + 1));
    let batch: Row[];
    try {
      const lines = decoder.decode(data).split("\n");
      if (lines.pop() !== "" || lines.length !== part.rows)
        throw new Error("Invalid row count");
      batch = lines.map((line) => rows.parse(JSON.parse(line)));
      if (
        batch[0]?.id !== part.first ||
        batch.at(-1)?.id !== part.last ||
        batch.some(
          (row, index) =>
            (index > 0 && row.id <= batch[index - 1]!.id) ||
            !included(manifest.scope, row.kind) ||
            (row.kind === "tombstone" && row.id !== "t:" + row.removed),
        )
      )
        throw new Error("Invalid record IDs or scope");
    } catch {
      throw new Error(
        "Backup record or sequence is invalid in chunk " + (part.index + 1),
      );
    }
    signal?.throwIfAborted();
    job = await progress.store.transaction(true, async (tx) => {
      const current = await tx.backup.get<RestoreJob>(restoreWork + "job");
      if (
        !current ||
        current.identity !== manifest.sha256 ||
        current.next !== part.index
      )
        throw new Conflict("Restore checkpoint changed");
      await Promise.all(
        batch.map((row) => tx.backup.put(restoreRows + row.id, row)),
      );
      const next = {
        identity: current.identity,
        next: current.next + 1,
        rows: current.rows + batch.length,
      };
      await tx.backup.put(restoreWork + "job", next);
      return next;
    });
    position += part.bytes;
    onProgress?.({ rows: job.rows, bytes: position, total: manifest.rows });
    if (job.next % 4 === 0) await pause();
  }
  signal?.throwIfAborted();
  await progress.store.transaction(true, async (tx) => {
    const current = await tx.backup.get<RestoreJob>(restoreWork + "job");
    if (
      !current ||
      current.identity !== manifest.sha256 ||
      current.next !== manifest.chunks.length ||
      current.rows !== manifest.rows
    )
      throw new Conflict("Restore checkpoint changed");
    await tx.backup.put(restoreWork + "ready", {
      identity: manifest.sha256,
      scope: manifest.scope,
    });
  });
  return manifest;
}
