import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { assessStaticBudget } from "./usage-model.ts";

const digest = (bytes: string | Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const kind = (path: string) => {
  const top = path.split("/")[0]!;
  if (
    [
      "question-bank",
      "grading-bank",
      "search-data",
      "release-data",
      "knowledge-data",
      "education-data",
      "learning-media",
      "print-data",
      "offline-packs",
      "packed-assets",
    ].includes(top)
  )
    return top;
  const ext = extname(path).toLowerCase();
  return /^manifest(?:\.|-)/u.test(path.split("/").at(-1)!)
    ? "manifest"
    : ext.slice(1) || "other";
};

export async function inventoryArtifact(root: string) {
  const files: { path: string; bytes: number; sha256: string }[] = [];
  async function visit(directory: string, prefix: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const name = prefix + entry.name;
      const location = join(directory, entry.name);
      if (entry.isSymbolicLink())
        throw new Error(`Symbolic link in deployment candidate: ${name}`);
      if (entry.isDirectory()) {
        await visit(location, name + "/");
        continue;
      }
      if (!entry.isFile())
        throw new Error(`Unsupported deployment asset: ${name}`);
      const { size } = await stat(location);
      if (!assessStaticBudget(files.length + 1, size).fits)
        throw new Error(
          "Deployment candidate exceeds Free static asset budget",
        );
      const bytes = await readFile(location);
      if (bytes.length !== size)
        throw new Error(`Asset changed during inspection: ${name}`);
      files.push({ path: name, bytes: size, sha256: digest(bytes) });
    }
  }
  await visit(root, "");
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const byKind: Record<string, { files: number; bytes: number }> =
    Object.create(null);
  for (const file of files) {
    const category = kind(file.path);
    const count = (byKind[category] ??= { files: 0, bytes: 0 });
    count.files++;
    count.bytes += file.bytes;
  }
  const totalBytes = files.reduce((sum, file) => sum + file.bytes, 0);
  const largest = Math.max(0, ...files.map((file) => file.bytes));
  return {
    version: 1,
    digest: digest(JSON.stringify(files)),
    totalFiles: files.length,
    totalBytes,
    largest,
    byKind,
    budget: assessStaticBudget(files.length, largest),
    files,
  };
}

export async function verifyArtifact(
  root: string,
  expected: Awaited<ReturnType<typeof inventoryArtifact>>,
) {
  const actual = await inventoryArtifact(root);
  if (
    expected.version !== 1 ||
    expected.digest !== digest(JSON.stringify(expected.files)) ||
    expected.digest !== actual.digest ||
    expected.totalFiles !== actual.totalFiles ||
    expected.totalBytes !== actual.totalBytes ||
    expected.largest !== actual.largest
  )
    throw new Error("Deployment candidate manifest mismatch");
  return actual;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const root = resolve(import.meta.dirname, "../apps/web/dist");
  const manifest = await inventoryArtifact(root);
  await verifyArtifact(root, manifest);
  console.log(JSON.stringify(manifest, null, 2));
}
