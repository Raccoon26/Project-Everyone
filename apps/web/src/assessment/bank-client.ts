import { sha256Hex } from "../../../../packages/assessment-engine/src/random.ts";
import { reviewAsset } from "./packed-client.ts";
import type {
  BankCatalog,
  IndexPage,
  Locator,
} from "../../../../packages/assessment-engine/src/contracts.ts";
function checkedPath(path: string) {
  if (
    !/^\/question-bank\/(?:items\/(?:exam-|shared-)?[1-9]\d*\/|pages\/[1-9]\d*\.json)$/u.test(
      path,
    ) &&
    !/^\/grading-bank\/(?:feedback\/[1-9]\d*(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?\/|(?:models|hints)\/[1-9]\d*\.json)$/u.test(
      path,
    )
  )
    throw new Error("Unrecognized bank asset");
  return path;
}
export type BankTrace = (stage: string, elapsed: number) => void;
export async function bankBytes(file?: Locator, trace?: BankTrace) {
  const path = file ? checkedPath(file.path) : "/question-bank/catalog.json";
  const limit = 512 * 1024;
  if (
    file &&
    (file.bytes < 1 ||
      file.bytes > limit ||
      !/^[a-f0-9]{64}$/u.test(file.sha256))
  )
    throw new Error("Invalid asset manifest");
  const headersStart = trace && performance.now();
  const response = await reviewAsset(path, file?.bytes ?? limit, {
    redirect: "error",
  });
  if (trace && headersStart !== undefined) {
    trace("headers", performance.now() - headersStart);
    const match = /^read;dur=(\d+(?:\.\d+)?)$/.exec(
      response.headers.get("Server-Timing") ?? "",
    );
    if (match) trace("fileRead", Number(match[1]));
  }
  const bodyStart = trace && performance.now();
  const expected = Number(response.headers.get("Content-Length"));
  if (!response.ok || expected > limit || !response.body)
    throw new Error("Question asset unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > (file?.bytes ?? limit)) {
        await reader.cancel();
        throw new Error("Question asset exceeds allowed size");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (trace && bodyStart !== undefined)
    trace("body", performance.now() - bodyStart);
  const hashStart = trace && performance.now();
  if (
    file &&
    (length !== file.bytes || (await sha256Hex(bytes)) !== file.sha256)
  )
    throw new Error("Question asset integrity check failed");
  if (file && trace && hashStart !== undefined)
    trace("hash", performance.now() - hashStart);
  const decodeStart = trace && performance.now();
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (trace && decodeStart !== undefined)
    trace("decode", performance.now() - decodeStart);
  return text;
}
export async function bankData<T>(file?: Locator, trace?: BankTrace) {
  const raw = await bankBytes(file, trace);
  const start = trace && performance.now();
  const data = JSON.parse(raw) as T;
  if (trace && start !== undefined) trace("parse", performance.now() - start);
  return data;
}

export async function bankPage(
  catalog: BankCatalog,
  page: number,
  group = "all",
  trace?: BankTrace,
) {
  const entry = catalog.indices[group];
  if (!entry || !Number.isInteger(page) || page < 1 || page > entry.pages)
    return undefined;
  if (page === 1 && entry.first) return bankData<IndexPage>(entry.first, trace);
  const directory = entry.directories[Math.floor((page - 1) / 64)];
  if (!directory) return undefined;
  const files = await bankData<Locator[]>(directory, trace);
  const file = files[(page - 1) % 64];
  if (!file) throw new Error("Question page missing");
  return bankData<IndexPage>(file, trace);
}

export async function locateReview(catalog: BankCatalog, id: string) {
  const bucket = catalog.reviewLookup?.find(({ through }) => id <= through);
  if (!bucket) return undefined;
  const index = await bankData<Record<string, number>>(bucket.file);
  const page = Object.hasOwn(index, id) ? index[id]! : 0;
  const contents = await bankPage(catalog, page);
  if (!contents) return undefined;
  const fixed = contents.fixed.find(({ key }) => key.id === id);
  const rule = contents.rules.find(({ key }) => key.id === id);
  return { page, contents, fixed, rule };
}
