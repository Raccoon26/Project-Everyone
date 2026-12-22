import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

/** Static resource integrity, with explicit user-clickable citations permitted for approved content. */
export function checkStaticLinks(
  root: string,
  emitted: string[],
  origin = "https://product-build.invalid",
  citations = false,
) {
  const documents = new Map(
    emitted
      .filter((path) => path.endsWith(".html"))
      .map((path) => [path, readFileSync(join(root, path), "utf8")]),
  );
  const files = new Set(emitted);
  let links = 0,
    externalCitations = 0;
  for (const [path, html] of documents) {
    const route = path.replace(/index\.html$/u, "");
    const documentUrl = new URL("/" + route, origin);
    for (const match of html.matchAll(/\s(href|src|action)="([^"]+)"/gu)) {
      const attribute = match[1],
        target = new URL(match[2]!.replaceAll("&amp;", "&"), documentUrl);
      assert(
        !target.username && !target.password && target.protocol === "https:",
        "Invalid URL in " + path,
      );
      if (target.origin !== origin) {
        const start = html.lastIndexOf("<", match.index),
          end = html.indexOf(">", match.index);
        const tag = html.slice(start, end + 1);
        assert(
          citations &&
            attribute === "href" &&
            /^<a\b/iu.test(tag) &&
            /\brel="[^"]*\bnoreferrer\b[^"]*"/iu.test(tag),
          "External resource or unprotected reference in " + path,
        );
        externalCitations++;
        continue;
      }
      const pathname = decodeURIComponent(target.pathname).slice(1);
      const file =
        pathname.endsWith("/") || pathname === ""
          ? pathname + "index.html"
          : pathname;
      assert(
        files.has(file) && existsSync(join(root, file)),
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
  return { pages: documents.size, links, externalCitations };
}
