import assert from "node:assert/strict";
import {
  cp,
  mkdir,
  readFile,
  readdir,
  realpath,
  writeFile,
} from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import {
  activatePacked,
  activePackedObjects,
  stagePacked,
} from "./packed-release.ts";
import { sha256 } from "../packages/content-schema/src/canonical.ts";
import { prepareAssetUpload } from "./prepare-isolated-validation.ts";

const repo = await realpath(resolve(import.meta.dirname, ".."));
const root = await realpath(join(repo, ".git/dev27-runtime"));
assert(root.startsWith(repo + sep));
const source = join(repo, "apps/web/dist-grading-review");
const product = join(root, "product-candidate");
const staging = join(root, "review-staging");
await mkdir(staging, { recursive: false });
const catalog = JSON.parse(
  await readFile(join(source, "search-data/catalog.json"), "utf8"),
);
assert.equal(catalog.channel, "test");
const files = (await readdir(source, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name));
const toPath = (file: string) =>
  "/" +
  relative(source, file)
    .split(sep)
    .join("/")
    .replace(/\/index\.html$/u, "/");
const assets = await Promise.all(
  files
    .filter((file) =>
      /^\/(?:question-bank|grading-bank|search-data)\//u.test(toPath(file)),
    )
    .map(async (file) => ({ path: toPath(file), bytes: await readFile(file) })),
);
assert(assets.length > 0);
const example = assets.find((item) =>
  item.path.startsWith("/question-bank/items/"),
)!;
const extra = {
  path: "/question-bank/items/9000002/",
  bytes: Buffer.from(
    example.bytes.toString() + "\n<!-- isolated synthetic release addition -->",
  ),
};
const options = { targetBytes: 16384, separateFamilies: true };
const initial = await stagePacked(staging, "dev27-initial", assets, 2, options);
const next = await stagePacked(
  staging,
  "dev27-update",
  [...assets, extra],
  2,
  options,
);
const revoked = sha256(extra.bytes);

const pageNames = [
  "en/search/index.html",
  "en/practice/index.html",
  "ko/search/index.html",
  "ko/practice/index.html",
  "en/learn/index.html",
];
const shell = join(root, "review-shell");
await cp(product, shell, { recursive: true, errorOnExist: true, force: false });
await cp(join(source, "_astro"), join(shell, "_astro"), {
  recursive: true,
  force: true,
});
for (const page of pageNames) {
  const html = await readFile(join(source, page), "utf8");
  assert(html.includes("</head>"));
  await writeFile(
    join(shell, page),
    html.replace(
      "</head>",
      '<meta name="pe-packed-test" content="enabled"></head>',
    ),
  );
}

async function snapshot(
  name: string,
  manifest: typeof initial,
  withdrawn: string[],
) {
  await activatePacked(staging, manifest, withdrawn, 0);
  const active = await readFile(join(staging, "active.json"));
  const visible = await activePackedObjects(staging, active);
  const output = join(root, name);
  await cp(shell, output, {
    recursive: true,
    errorOnExist: true,
    force: false,
  });
  const packed = join(output, "packed-assets");
  await mkdir(join(packed, "objects"), { recursive: true });
  await writeFile(join(packed, "active.json"), active);
  for (const hash of visible)
    await cp(
      join(staging, "objects", hash + ".bin"),
      join(packed, "objects", hash + ".bin"),
    );
  const prepared = await prepareAssetUpload(output);
  await writeFile(join(root, name + "-upload.json"), JSON.stringify(prepared));
  return {
    name,
    objects: visible.size,
    release: JSON.parse(active.toString()).release,
    manifest: manifest.manifest.sha256,
    files: prepared.artifact.totalFiles,
    bytes: prepared.artifact.totalBytes,
    digest: prepared.artifact.digest,
  };
}

const before = await snapshot("review-initial", initial, []);
const after = await snapshot("review-update", next, []);
const rollback = await snapshot("review-rollback", initial, [revoked]);
await assert.rejects(activatePacked(staging, next, [], 0), /withdrawn/u);
const report = JSON.stringify({
  source: "DEV-20/24/25 test grading fixtures",
  logicalObjects: assets.length,
  revoked,
  extraPath: extra.path,
  before,
  after,
  rollback,
});
await writeFile(join(root, "review-prep.log"), report);
console.log(report);
