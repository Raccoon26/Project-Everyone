import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { productRoot } from "./design-review-server.mjs";
import { assessStaticBudget } from "./usage-model.ts";

const emitted = readdirSync(productRoot, {
  withFileTypes: true,
  recursive: true,
})
  .filter((entry) => entry.isFile())
  .map((entry) =>
    relative(productRoot, join(entry.parentPath, entry.name))
      .split(sep)
      .join("/"),
  );
const assetBudget = assessStaticBudget(
  emitted.length,
  emitted.reduce(
    (largest, file) =>
      Math.max(largest, statSync(join(productRoot, file)).size),
    0,
  ),
);
assert(
  assetBudget.fits,
  "Public build exceeds the recorded Cloudflare Free static asset limits: " +
    JSON.stringify(assetBudget),
);
const forbidden =
  /(?:^|\/)(?:design-system|foundation-check|admin|fixture[^/]*|tests|learning-media|question-bank|grading-bank|knowledge-data|print-data|packed-assets|progress-check|review-check|planning-check|learn\/recovery)(?:[/.]|$)/i;
assert(
  !emitted.some((file) => forbidden.test(file)),
  "Internal routes or fixtures in the public build",
);
const pages = emitted.filter((file) => file.endsWith(".html"));
assert(pages.includes("404.html"), "Missing static 404");
const search = JSON.parse(
  readFileSync(join(productRoot, "search-data/catalog.json"), "utf8"),
);
assert.equal(
  search.channel,
  "public",
  "Search channel leaked a review release",
);
assert.match(search.manifest.sha256, /^[a-f0-9]{64}$/u);
const searchBytes = readFileSync(
  join(productRoot, "search-data", search.manifest.sha256 + ".json"),
);
assert.equal(
  createHash("sha256").update(searchBytes).digest("hex"),
  search.manifest.sha256,
);
assert.deepEqual(
  JSON.parse(searchBytes).segments,
  [],
  "Only an approved catalogue may publish learning content",
);
const webApp = JSON.parse(
  readFileSync(join(productRoot, "app.webmanifest"), "utf8"),
);
assert.equal(webApp.scope, "/");
assert.equal(webApp.start_url, "/offline/");
assert.equal(webApp.display, "standalone");
assert(pages.includes("offline/index.html"), "Missing offline start page");
assert(
  pages.includes("laboratory/index.html"),
  "Missing public laboratory status page",
);
for (const route of ["curricula", "exams"])
  assert(
    pages.includes(`${route}/index.html`),
    "Missing public education route: " + route,
  );
assert(
  !emitted.some((path) => path.startsWith("education-data/")),
  "Unapproved education projection in public build",
);
assert(
  !pages.some((path) => /(?:^|\/)laboratory\/.+\/index\.html$/u.test(path)),
  "Synthetic laboratory pages leaked to product",
);
assert(emitted.includes("service-worker.js"), "Missing worker");
for (const icon of webApp.icons)
  assert(emitted.includes(icon.src.slice(1)), "Missing install icon");
assert.deepEqual(
  JSON.parse(readFileSync(join(productRoot, "offline-catalog.json"), "utf8")),
  { version: 1, channel: "public", packs: [] },
);
assert(
  !emitted.some((name) => name.startsWith("offline-packs/")),
  "Review packs projected to the public origin",
);
assert(
  pages.includes("learn/index.html"),
  "Missing public textbook status page",
);
for (const route of [
  "my-learning/mistakes/",
  "my-learning/review/",
  "my-learning/review/cards/",
  "my-learning/review/calendar/",
  "my-learning/planning/",
  "my-learning/planning/diagnostic/",
  "my-learning/planning/exams/",
  "my-learning/planning/session/",
  "my-learning/planning/results/",
  "knowledge/",
  "teachers/print/",
  "my-learning/pathways/",
])
  assert(
    pages.includes(route + "index.html"),
    "Missing public review route: " + route,
  );
assert(
  !emitted.some((name) =>
    /(?:^|\/)courses\/reader-[^/]+\/(?:textbook|units)\//.test(name),
  ),
  "Synthetic textbook routes in the public build",
);
const documents = new Map(
  pages.map((path) => [path, readFileSync(join(productRoot, path), "utf8")]),
);
const origin = "https://product-build.invalid";
let links = 0;

for (const [path, html] of documents) {
  assert(
    !/<meta\b[^>]*name=["']pe-packed-test["']/iu.test(html),
    "Packed synthetic review mode leaked into public HTML: " + path,
  );
  assert(
    ![
      "NAVIGATION_FIXTURE",
      "DEV-00 기술 검증",
      "WITHDRAWN_BODY_SHALL_NOT_RENDER",
      "UNAPPROVED_BODY_SHALL_NOT_RENDER",
      "HIGH_RISK_SYNTHETIC_BODY_SHALL_NOT_RENDER",
      "DEV05_SYNTHETIC",
      "DEV06_SYNTHETIC",
      "DEV08_SYNTHETIC",
      "DEV12_SYNTHETIC",
      "data-gr-feedback",
      "DEV07_PRIVATE",
      "DEV07_RESTRICTED",
      "data-question-practice",
      "Classifying and organizing",
      "Synthetic interdisciplinary sample",
    ].some((marker) => html.includes(marker)),
    "Test fixture in public HTML",
  );
  const route = path.replace(/index\.html$/, "");
  const documentUrl = new URL("/" + route, origin);
  for (const match of html.matchAll(/\b(href|src|action)="([^"]+)"/g)) {
    const attribute = match[1];
    const target = new URL(match[2].replaceAll("&amp;", "&"), documentUrl);
    assert.equal(
      target.origin,
      origin,
      "External " + attribute + " in " + path,
    );
    assert(
      !target.username && !target.password && target.protocol === "https:",
      "Invalid URL in " + path,
    );
    const pathname = decodeURIComponent(target.pathname).slice(1);
    const file =
      pathname.endsWith("/") || pathname === ""
        ? pathname + "index.html"
        : pathname;
    assert(
      emitted.includes(file) && existsSync(join(productRoot, file)),
      `Missing URL target ${target.pathname} in ${path}`,
    );
    if (target.hash && documents.has(file)) {
      const id = decodeURIComponent(target.hash.slice(1));
      assert(
        documents.get(file)?.includes('id="' + id + '"'),
        `Missing URL fragment ${target.hash} in ${path}`,
      );
    }
    links++;
  }
}
console.log(
  `Public build: ${pages.length} HTML pages, ${emitted.length} files, ${links} local link/resource/action references checked`,
);
