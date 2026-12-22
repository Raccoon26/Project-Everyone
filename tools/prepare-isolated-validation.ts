import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, join, resolve, sep } from "node:path";
import { inventoryArtifact, verifyArtifact } from "./production-artifact.ts";
import { projectCloudflareAccountId } from "./cloudflare-account.ts";

export const isolatedPlan = {
  accountId: projectCloudflareAccountId,
  worker: "project-everyone-dev27-validation",
  database: "project-everyone-dev27-validation-db",
  compatibilityDate: "2026-12-20",
  previewsEnabled: false,
  requestBudget: 4000,
  readBudget: 50000,
  writeBudget: 5000,
  assets: {
    html_handling: "auto-trailing-slash",
    not_found_handling: "404-page",
    run_worker_first: true,
  },
  defaults: {
    SYNC_ENABLED: "0",
    SYNC_READ_ONLY: "1",
    LOCALE_ENABLED: "0",
    ISOLATION_SYNTHETIC_SYNC: "0",
  },
};

export const dev28Plan = {
  ...isolatedPlan,
  worker: "project-everyone-dev28-validation",
  database: "project-everyone-dev28-validation-db",
};

export const dev29Plan = {
  ...isolatedPlan,
  worker: "project-everyone-dev29-validation",
  database: "project-everyone-dev29-validation-db",
  requestBudget: 6000,
};

export const dev31Plan = {
  ...dev29Plan,
  worker: "project-everyone-dev31-validation",
  database: "project-everyone-dev31-validation-db",
  journal: "project-everyone-dev31-validation-journal",
};

export const dev32Plan = {
  ...dev31Plan,
  worker: "project-everyone-dev32-validation",
  database: "project-everyone-dev32-validation-db",
  journal: "project-everyone-dev32-validation-journal",
  requestBudget: 3000,
  readBudget: 30000,
  writeBudget: 3000,
};

export async function prepareAssetUpload(root: string) {
  const artifact = await inventoryArtifact(root);
  const manifest: Record<string, { hash: string; size: number }> = {};
  const entries: Record<string, { path: string; sha256: string }> = {};
  for (const item of artifact.files) {
    const bytes = await readFile(join(root, item.path));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), item.sha256);
    // Cloudflare direct uploads accept 32 hexadecimal characters. The full
    // SHA-256 in the artifact remains the integrity contract.
    const hash = createHash("sha256")
      .update(bytes.toString("base64") + extname(item.path).slice(1))
      .digest("hex")
      .slice(0, 32);
    const previous = entries[hash];
    if (
      previous &&
      (previous.sha256 !== item.sha256 ||
        extname(previous.path) !== extname(item.path))
    )
      throw new Error("Asset upload hash collision");
    entries[hash] = { path: item.path, sha256: item.sha256 };
    manifest["/" + item.path] = { hash, size: item.bytes };
  }
  await verifyArtifact(root, artifact);
  return { artifact, manifest, entries };
}

export async function prepareProductCandidate(root: string, output: string) {
  const original = await inventoryArtifact(root);
  const forbidden =
    /(?:^|\/)(?:admin|fixture[^/]*|tests|question-bank|grading-bank|packed-assets|offline-packs|design-system)(?:[/.]|$)/iu;
  assert(
    !original.files.some(({ path }) => forbidden.test(path)),
    "Product includes private or synthetic assets",
  );
  const catalog = JSON.parse(
    await readFile(join(root, "search-data/catalog.json"), "utf8"),
  );
  assert.equal(catalog.channel, "public");
  assert.deepEqual(
    JSON.parse(
      await readFile(
        join(root, "search-data", catalog.manifest.sha256 + ".json"),
        "utf8",
      ),
    ).segments,
    [],
  );
  await mkdir(output, { recursive: false });
  for (const { path } of original.files) {
    const target = join(output, path);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(root, path), target);
  }
  const prepared = await prepareAssetUpload(output);
  assert.equal(prepared.artifact.digest, original.digest);
  return prepared;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  const repo = await realpath(resolve(import.meta.dirname, ".."));
  const dev32 = process.argv.includes("--dev32");
  const dev31 = process.argv.includes("--dev31");
  const dev29 = process.argv.includes("--dev29");
  const dev28 = process.argv.includes("--dev28");
  const plan = dev32
    ? dev32Plan
    : dev31
      ? dev31Plan
      : dev29
        ? dev29Plan
        : dev28
          ? dev28Plan
          : isolatedPlan;
  const output = await realpath(
    join(
      repo,
      dev32
        ? ".git/dev32-runtime"
        : dev31
          ? ".git/dev31-runtime"
          : dev29
            ? ".git/dev29-runtime"
            : dev28
              ? ".git/dev28-runtime"
              : ".git/dev27-runtime",
    ),
  );
  const tools = await realpath(resolve(process.env.PE_LOCAL_TOOLS ?? ""));
  assert(output.startsWith(repo + sep) && tools.startsWith(repo + sep));
  const require = createRequire(join(tools, "package.json"));
  const { build } = require("esbuild");
  await build({
    entryPoints: [join(repo, "infrastructure/isolated-worker.ts")],
    bundle: true,
    platform: "browser",
    format: "esm",
    target: "es2024",
    outfile: join(output, "worker.js"),
  });
  const candidate = join(output, "product-candidate");
  const prepared = await prepareProductCandidate(
    dev28 || dev29 || dev31
      ? join(output, "google-product")
      : join(repo, "apps/web/dist"),
    candidate,
  );
  await writeFile(
    join(output, "product-upload.json"),
    JSON.stringify(prepared),
  );
  await writeFile(
    join(output, "isolation-plan.json"),
    JSON.stringify(plan, null, 2),
  );
  console.log(
    JSON.stringify({
      files: prepared.artifact.totalFiles,
      bytes: prepared.artifact.totalBytes,
      largest: prepared.artifact.largest,
      sha256: prepared.artifact.digest,
      uploadHashes: Object.keys(prepared.entries).length,
    }),
  );
}
