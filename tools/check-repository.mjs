import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(join(root, path));
const hash = (data) => createHash("sha256").update(data).digest("hex");
const baseline = "design/baseline-01c";
const baselineRoot = join(root, baseline);
const sums = read(`${baseline}/SHA256SUMS.txt`);
assert.equal(
  hash(sums),
  "3db194be46742d9db397cd52db1c8451e4a564b8c7b9efbe83fcd5a758fd7791",
  "The checksum manifest must match the registered DESIGN-01C baseline",
);

const verified = new Set(["SHA256SUMS.txt"]);
for (const line of sums.toString("utf8").trimEnd().split(/\r?\n/)) {
  const match = /^([a-f0-9]{64}) {2}([\w./-]+)$/.exec(line);
  assert(match, "Invalid baseline checksum entry");
  const [, digest, path] = match;
  assert(
    !path.split("/").some((part) => !part || part === "." || part === ".."),
    path,
  );
  assert(!verified.has(path), `Duplicate checksum entry: ${path}`);
  assert.equal(
    hash(read(`${baseline}/${path}`)),
    digest,
    `Baseline changed: ${path}`,
  );
  verified.add(path);
}
const files = readdirSync(baselineRoot, {
  recursive: true,
  withFileTypes: true,
});
assert(
  !files.some((file) => !file.isDirectory() && !file.isFile()),
  "Unexpected special file in baseline",
);
const paths = files
  .filter((file) => file.isFile())
  .map((file) =>
    relative(baselineRoot, join(file.parentPath, file.name))
      .split(sep)
      .join("/"),
  );
assert.deepEqual(
  paths.sort(),
  [...verified].sort(),
  "Design baseline file set changed",
);

const designMap = read("docs/design-system/screen-map.md").toString("utf8");
const screens = JSON.parse(read(`${baseline}/screens.json`));
const mapped = [
  ...designMap.matchAll(/^\|[ \t]+(\d{2})[ \t]+\|[ \t]+([^|]+)\|.+$/gm),
];
assert.deepEqual(
  mapped.map((match) => match[1]),
  screens.map((screen) => screen.id),
  "DEV-01 screen map does not cover all reference IDs",
);
for (const [index, match] of mapped.entries()) {
  const screen = screens[index];
  assert.equal(
    match[2].trim(),
    screen.name,
    `Unexpected mapped title for screen ${screen.id}`,
  );
  for (const mode of ["desktop", "tablet", "mobile", "dark"]) {
    const path = `screens/${mode}/${screen.id}.png`;
    assert(
      verified.has(path) && match[0].includes(path),
      `Missing mapped reference: ${path}`,
    );
  }
  assert(
    match[0].includes(screen.ad ? "최하단 최대 1" : "금지"),
    `Missing ad mapping for screen ${screen.id}`,
  );
}
console.log(
  `DEV-01 screen map: ${mapped.length} screen IDs, ${mapped.length * 4} verified reference paths`,
);

const productMap = read("docs/web/screen-status.md").toString("utf8");
const productRows = [
  ...productMap.matchAll(/^\|[ \t]+(\d{2})[ \t]+\|[ \t]+([^|]+)\|.+$/gm),
];
assert.deepEqual(
  productRows.map((row) => row[1]),
  screens.map(({ id }) => id),
  "DEV-02 status map is incomplete",
);
for (const [index, row] of productRows.entries()) {
  const screen = screens[index];
  assert.equal(row[2].trim(), screen.name);
  const cells = row[0].split("|").map((cell) => cell.trim());
  assert(
    ["IMPLEMENTED", "PARTIAL", "PLANNED", "INTERNAL_ONLY"].includes(cells[6]),
    "Missing implementation state: " + screen.id,
  );
  for (const mode of ["desktop", "tablet", "mobile", "dark"]) {
    assert(
      cells[3].includes(`screens/${mode}/${screen.id}.png`),
      "Missing product reference: " + screen.id,
    );
  }
}
const dev02 = JSON.parse(read("docs/web/requirements-trace.json"));
assert.deepEqual(
  dev02.map(({ section }) => section),
  Array.from({ length: 26 }, (_, index) => index),
  "Incomplete DEV-02 trace",
);
console.log(
  `DEV-02 status map: ${productRows.length} screens; ${dev02.length} instruction sections traced`,
);

const requirements = read(`${baseline}/docs/PROJECT-REQUIREMENTS.md`).toString(
  "utf8",
);
const sections = [...requirements.matchAll(/^## (.+)$/gm)].map((match) =>
  match[1].trim(),
);
const manifest = JSON.parse(read("docs/requirements-trace.json"));
assert.deepEqual(
  manifest.baseline.map((row) => row.source),
  sections,
  "A v1.2 requirements section is missing",
);
assert.deepEqual(
  manifest.dev00.map((row) => row.section),
  Array.from({ length: 19 }, (_, index) => index),
  "A DEV-00 instruction section is missing",
);
const dev03 = JSON.parse(read("docs/content/requirements-trace.json"));
assert.deepEqual(
  dev03.map(({ section }) => section),
  [...Array.from({ length: 29 }, (_, index) => index), "10-A"],
  "Incomplete DEV-03 trace",
);
console.log("DEV-03 content trace: " + dev03.length + " instruction sections");
const dev04 = JSON.parse(read("docs/localization/requirements-trace.json"));
assert.deepEqual(
  dev04.map(({ section }) => section),
  Array.from({ length: 33 }, (_, index) => index),
  "Incomplete DEV-04 trace",
);
console.log(
  "DEV-04 localization trace: " + dev04.length + " instruction sections",
);
const dev05 = JSON.parse(read("docs/learning/requirements-trace.json"));
assert.deepEqual(
  dev05.map(({ section }) => section),
  [
    ...Array.from({ length: 38 }, (_, index) => index),
    ...Array.from({ length: 14 }, (_, index) => "PERMANENT-" + (index + 1)),
  ],
  "Incomplete DEV-05 and permanent learning requirements trace",
);
console.log(
  "DEV-05 learning trace: 38 instruction sections and 14 permanent sections",
);
const dev09 = JSON.parse(read("docs/progress/requirements-trace.json"));
assert.deepEqual(
  dev09.map(({ section }) => section),
  Array.from({ length: 42 }, (_, index) => index),
  "Incomplete DEV-09 study progress trace",
);
console.log("DEV-09 progress trace: 42 instruction sections");
const dev10 = JSON.parse(read("docs/review/requirements-trace.json"));
assert.deepEqual(
  dev10.map(({ section }) => section),
  Array.from({ length: 46 }, (_, index) => index),
  "Incomplete DEV-10 review requirements trace",
);
console.log("DEV-10 review trace: 46 instruction sections");
const dev11 = JSON.parse(read("docs/planning/requirements-trace.json"));
assert.deepEqual(
  dev11.map(({ section }) => section),
  Array.from({ length: 52 }, (_, index) => index),
  "Incomplete DEV-11 planning requirements trace",
);
console.log("DEV-11 planning trace: 52 instruction sections");
for (const row of [
  ...manifest.baseline,
  ...manifest.dev00,
  ...dev02,
  ...dev03,
  ...dev04,
  ...dev05,
  ...dev09,
  ...dev10,
  ...dev11,
]) {
  assert(row.summary.trim() && row.evidence.length, "Empty requirements trace");
  for (const { path, marker } of row.evidence) {
    assert(
      marker.trim() && read(path).toString("utf8").includes(marker),
      `Missing traced evidence: ${path} · ${marker}`,
    );
  }
}
const roadmap = read("docs/roadmap.md").toString("utf8");
const stages = [...roadmap.matchAll(/^\| DEV-(\d{2}) \|/gm)].map(
  (match) => match[1],
);
assert.deepEqual(
  stages,
  Array.from({ length: 26 }, (_, index) => String(index).padStart(2, "0")),
  "The detailed roadmap must cover each DEV stage exactly once",
);
console.log(
  `Design baseline: ${verified.size} files, ${verified.size - 1} SHA-256 entries`,
);
console.log(
  `Requirements trace: ${sections.length} v1.2 sections, ${manifest.dev00.length} DEV-00 sections, ${stages.length} roadmap stages`,
);
