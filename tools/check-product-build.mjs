import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { productRoot } from "./design-review-server.mjs";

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
const forbidden =
  /(?:^|\/)(?:design-system|foundation-check|admin|fixture[^/]*|tests|learning-media|question-bank|grading-bank|knowledge-data|progress-check|review-check|planning-check|learn\/recovery)(?:[/.]|$)/i;
assert(
  !emitted.some((file) => forbidden.test(file)),
  "Internal routes or fixtures in the public build",
);
const pages = emitted.filter((file) => file.endsWith(".html"));
assert(pages.includes("404.html"), "Missing static 404");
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
