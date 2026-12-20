import {
  PackedReader,
  type PackedRead,
} from "../../../../packages/content-schema/src/packed-assets.ts";
import { diagnostic } from "../beta/diagnostics.ts";

export function packedReview() {
  return !!document.querySelector(
    'meta[name="pe-packed-test"][content="enabled"]',
  );
}
let reader: PackedReader | undefined;
async function read(path: string, max: number) {
  const response = await fetch(path, {
    credentials: "omit",
    redirect: "error",
    cache: path.endsWith("active.json") ? "no-store" : "default",
  });
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("Content-Length")) > max
  )
    throw new Error("Packed asset unavailable");
  const chunks: Uint8Array[] = [];
  let length = 0;
  const stream = response.body.getReader();
  try {
    for (;;) {
      const next = await stream.read();
      if (next.done) break;
      if (length + next.value.length > max)
        throw new Error("Packed asset exceeds bound");
      chunks.push(next.value);
      length += next.value.length;
    }
  } finally {
    await stream.cancel().catch(() => undefined);
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}
export async function reviewAsset(
  path: string,
  maximum: number,
  options: RequestInit = {},
  scopedRead?: PackedRead,
) {
  if (!packedReview()) return fetch(path, options);
  try {
    const bytes = scopedRead
      ? await scopedRead(path, maximum)
      : await (reader ??= new PackedReader(read, true)).get(path, maximum);
    return new Response(new Uint8Array(bytes), {
      headers: { "Content-Length": String(bytes.length) },
    });
  } catch (error) {
    diagnostic("integrity", "mismatch");
    throw error;
  }
}
export async function checkPackedReview() {
  if (packedReview())
    await (reader ??= new PackedReader(read, true)).assertCurrent();
}
export async function withPackedReview<T>(
  work: (scopedRead?: PackedRead) => Promise<T>,
) {
  if (!packedReview()) return work();
  return (reader ??= new PackedReader(read, true)).withRead(work);
}
