import { sha256Hex } from "../../assessment-engine/src/random.ts";

export const packLimit = 2 * 1024 * 1024;
export const objectLimit = 25 * 1024 * 1024;
export const packedRoot = "/packed-assets/";
const hash = /^[a-f0-9]{64}$/u;
const releases = /^[a-z0-9][a-z0-9-]{0,95}$/u;
export type ObjectRef = { sha256: string; bytes: number };
export type Member = ObjectRef & { pack: ObjectRef; offset: number };
export type PackedManifest = {
  version: 1;
  channel: "test";
  release: string;
  prefixDigits: 1 | 2;
  buckets: Record<string, ObjectRef>;
};
export type PackedPointer = {
  version: 1;
  channel: "test";
  release: string;
  manifest: ObjectRef;
  withdrawn: string[];
};
export class PackedReleaseChanged extends Error {
  constructor() {
    super("Packed release changed; reload the page");
  }
}

export function logicalPath(path: string) {
  return (
    /^\/(?:question-bank|grading-bank|search-data|print-data|knowledge-data|education-data|learning-media|release-data)\/(?:[a-zA-Z0-9][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9][a-zA-Z0-9_.-]*\/?$/u.test(
      path,
    ) && !path.split("/").some((part) => part === "." || part === "..")
  );
}
export function objectRef(value: unknown): value is ObjectRef {
  if (!value || typeof value !== "object") return false;
  const item = value as ObjectRef;
  return (
    typeof item.sha256 === "string" &&
    hash.test(item.sha256) &&
    Number.isSafeInteger(item.bytes) &&
    item.bytes > 0 &&
    item.bytes <= objectLimit
  );
}
export function memberRef(value: unknown): value is Member {
  if (!objectRef(value)) return false;
  const item = value as Member;
  return (
    objectRef(item.pack) &&
    Number.isSafeInteger(item.offset) &&
    item.offset >= 0 &&
    item.offset + item.bytes <= item.pack.bytes
  );
}
export function pointerOf(value: unknown): PackedPointer {
  const item = value as PackedPointer;
  if (
    !item ||
    item.version !== 1 ||
    item.channel !== "test" ||
    typeof item.release !== "string" ||
    !releases.test(item.release) ||
    !objectRef(item.manifest) ||
    !Array.isArray(item.withdrawn) ||
    item.withdrawn.some((id) => typeof id !== "string" || !hash.test(id)) ||
    new Set(item.withdrawn).size !== item.withdrawn.length
  )
    throw new Error("Invalid test packed pointer");
  return item;
}
export function manifestOf(
  value: unknown,
  pointer: PackedPointer,
): PackedManifest {
  const item = value as PackedManifest;
  if (
    !item ||
    item.version !== 1 ||
    item.channel !== "test" ||
    item.release !== pointer.release ||
    (item.prefixDigits !== 1 && item.prefixDigits !== 2) ||
    !item.buckets ||
    typeof item.buckets !== "object" ||
    Array.isArray(item.buckets) ||
    Object.entries(item.buckets).some(
      ([key, ref]) =>
        key.length !== item.prefixDigits ||
        !/^[a-f0-9]+$/u.test(key) ||
        !objectRef(ref),
    )
  )
    throw new Error("Invalid test packed manifest");
  return item;
}
export const bucketFor = async (path: string, digits: 1 | 2 = 2) =>
  (await sha256Hex(new TextEncoder().encode(path))).slice(0, digits);
export const objectPath = (ref: ObjectRef) =>
  packedRoot + "objects/" + ref.sha256 + ".bin";
const decode = (bytes: Uint8Array) =>
  JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  ) as unknown;
type Read = (path: string, max: number) => Promise<Uint8Array>;
export type PackedRead = Read;

export class PackedReader {
  private objects = new Map<
    string,
    { pending: Promise<Uint8Array>; bytes: number }
  >();
  private cachedBytes = 0;
  private manifest?: Promise<{
    pointer: PackedPointer;
    manifest: PackedManifest;
  }>;
  private current?: Promise<PackedPointer>;
  private read: Read;
  private readonly live: boolean;
  constructor(read: Read, live = false) {
    this.read = read;
    this.live = live;
  }
  private async checked(ref: ObjectRef) {
    const cached = this.objects.get(ref.sha256);
    if (cached) {
      if (cached.bytes !== ref.bytes)
        throw new Error("Packed object size mismatch");
      this.objects.delete(ref.sha256);
      this.objects.set(ref.sha256, cached);
      return cached.pending;
    }
    const pending = this.read(objectPath(ref), ref.bytes).then(
      async (bytes) => {
        if (
          bytes.length !== ref.bytes ||
          (await sha256Hex(new Uint8Array(bytes))) !== ref.sha256
        )
          throw new Error("Packed object integrity mismatch");
        return bytes;
      },
    );
    const cacheLimit = 8 * 1024 * 1024;
    if (ref.bytes <= cacheLimit) {
      while (
        this.objects.size >= 32 ||
        this.cachedBytes + ref.bytes > cacheLimit
      ) {
        const key = this.objects.keys().next().value!;
        this.cachedBytes -= this.objects.get(key)!.bytes;
        this.objects.delete(key);
      }
      this.objects.set(ref.sha256, { pending, bytes: ref.bytes });
      this.cachedBytes += ref.bytes;
    }
    try {
      return await pending;
    } catch (error) {
      const entry = this.objects.get(ref.sha256);
      if (entry?.pending === pending) {
        this.cachedBytes -= entry.bytes;
        this.objects.delete(ref.sha256);
      }
      throw error;
    }
  }
  private currentPointer() {
    return (this.current ??= this.read(packedRoot + "active.json", objectLimit)
      .then((bytes) => pointerOf(decode(bytes)))
      .finally(() => {
        this.current = undefined;
      }));
  }
  private async active(pointer: PackedPointer) {
    return {
      pointer,
      manifest: manifestOf(
        decode(await this.checked(pointer.manifest)),
        pointer,
      ),
    };
  }
  private async selection() {
    const latest = await this.currentPointer();
    const selected = await (this.manifest ??= this.active(latest).catch(
      (error) => {
        this.manifest = undefined;
        throw error;
      },
    ));
    if (
      this.live &&
      (selected.pointer.manifest.sha256 !== latest.manifest.sha256 ||
        selected.pointer.release !== latest.release ||
        JSON.stringify(selected.pointer.withdrawn) !==
          JSON.stringify(latest.withdrawn))
    )
      throw new PackedReleaseChanged();
    return { ...selected, latest };
  }
  async withRead<T>(work: (read: PackedRead) => Promise<T>) {
    const selected = await this.selection();
    let closed = false;
    try {
      const result = await work((path, max) => {
        if (closed) throw new Error("Packed read scope closed");
        return this.readMember(path, max, selected);
      });
      const latest = await this.currentPointer();
      if (
        selected.pointer.manifest.sha256 !== latest.manifest.sha256 ||
        selected.pointer.release !== latest.release ||
        JSON.stringify(selected.pointer.withdrawn) !==
          JSON.stringify(latest.withdrawn)
      )
        throw new PackedReleaseChanged();
      return result;
    } finally {
      closed = true;
    }
  }
  async assertCurrent() {
    await this.selection();
  }
  async get(path: string, maximum: number) {
    return this.readMember(path, maximum, await this.selection());
  }
  private async readMember(
    path: string,
    maximum: number,
    selected: Awaited<ReturnType<PackedReader["selection"]>>,
  ) {
    if (
      !logicalPath(path) ||
      !Number.isSafeInteger(maximum) ||
      maximum < 1 ||
      maximum > objectLimit
    )
      throw new Error("Invalid packed member path or limit");
    const { pointer, manifest, latest } = selected;
    const bucket =
      manifest.buckets[await bucketFor(path, manifest.prefixDigits)];
    if (!bucket) throw new Error("Packed member unavailable");
    const index = decode(await this.checked(bucket)) as Record<string, unknown>;
    if (!index || typeof index !== "object" || !Object.hasOwn(index, path))
      throw new Error("Packed member unavailable");
    const member = index[path];
    if (
      !memberRef(member) ||
      member.bytes > maximum ||
      pointer.withdrawn.includes(member.sha256) ||
      latest.withdrawn.includes(member.sha256)
    )
      throw new Error("Invalid or withdrawn packed member");
    const pack = await this.checked(member.pack);
    const bytes = pack.slice(member.offset, member.offset + member.bytes);
    if ((await sha256Hex(new Uint8Array(bytes))) !== member.sha256)
      throw new Error("Packed member integrity mismatch");
    return bytes;
  }
}
