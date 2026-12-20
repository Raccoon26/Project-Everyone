import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

const sha = (value) => createHash("sha256").update(value).digest("hex");
const assetLimit = 25 * 1024 * 1024;
const mime = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  webmanifest: "application/manifest+json; charset=utf-8",
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  avif: "image/avif",
  wav: "audio/wav",
};
const builtAsset = /^\/_astro\/[A-Za-z0-9_.-]+\.(?:js|css|png|webp)$/u;
const localOrigin = "https://offline.invalid";
const localized = "(?:[a-z]{2,3}(?:-[a-z]{4})?/)?";
const shellPage = new RegExp(
  "^/" +
    localized +
    "(?:offline/|search/|teachers/print/|my-learning/(?:[a-z-]+/)*)?$",
  "u",
);
const textbook = new RegExp(
  "^/(" + localized + ")courses/([^/]+)/textbook/$",
  "u",
);
const experiment = /^\/(en|ko)\/laboratory\/[a-z0-9][a-z0-9-]*\/[1-9]\d*\/$/u;

const book =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="8" fill="#194b77"/><g transform="translate(14 14) scale(.9)" fill="none" stroke="#fff"><path d="M3 8h12l5 4 5-4h12v23H25l-5 4-5-4H3z" stroke-width="2.4"/><path d="M20 12v23M8 14h7m-7 5h7m-7 5h7m10-10h7m-7 5h7m-7 5h7" stroke-width="1.6"/></g></svg>';
function titleOf(html, fallback) {
  return (html.match(/<title>([^<]+)<\/title>/u)?.[1] ?? fallback)
    .replace(/ · Project Everyone$/u, "")
    .replaceAll("&amp;", "&")
    .replaceAll("&#39;", "'")
    .replaceAll("&quot;", '"');
}

export async function buildOffline(
  root,
  {
    review = false,
    release = null,
    question = false,
    grading = false,
    search,
    education = [],
  } = {},
) {
  const directory = join(root, "offline-packs");
  await mkdir(directory, { recursive: true });
  await Promise.all(
    [192, 512].map((size) =>
      sharp(Buffer.from(book))
        .resize(size)
        .png()
        .toFile(join(root, `app-icon-${size}.png`)),
    ),
  );
  await writeFile(
    join(root, "app.webmanifest"),
    JSON.stringify({
      id: "/",
      name: "Project Everyone",
      short_name: "Everyone",
      start_url: "/offline/",
      scope: "/",
      display: "standalone",
      background_color: "#f5f7f8",
      theme_color: "#194b77",
      icons: [192, 512].map((size) => ({
        src: `/app-icon-${size}.png`,
        sizes: `${size}x${size}`,
        type: "image/png",
        purpose: "any",
      })),
    }),
  );
  const emitted = (
    await readdir(root, { recursive: true, withFileTypes: true })
  )
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(root.length)
        .replaceAll("\\", "/")
        .replace(/^\//u, ""),
    )
    .sort();
  const urls = new Map(
    emitted.map((file) => [
      "/" +
        file
          .split("/")
          .map(encodeURIComponent)
          .join("/")
          .replace(/(^|\/)index\.html$/u, "$1"),
      file,
    ]),
  );
  const cached = new Map();
  const source = (file) => readFile(join(root, file));
  function resolve(raw, from) {
    try {
      const result = new URL(raw, new URL(from, localOrigin));
      return result.origin === localOrigin &&
        !result.search &&
        !result.hash &&
        urls.has(result.pathname)
        ? result.pathname
        : undefined;
    } catch {
      return undefined;
    }
  }
  async function describe(path) {
    if (!cached.has(path))
      cached.set(
        path,
        (async () => {
          const file = urls.get(path);
          if (!file) throw new Error("Missing offline resource " + path);
          const body = await source(file);
          if (body.length === 0 || body.length > assetLimit)
            throw new Error("Offline resource exceeds the file bound " + path);
          const type = mime[file.split(".").at(-1)];
          if (!type) throw new Error("Unknown offline resource type " + path);
          const bodyText = /\.(?:html|js|css)$/u.test(file)
            ? body.toString("utf8")
            : "";
          const dependencies = [];
          if (file.endsWith(".html")) {
            for (const [, tag, attrs] of bodyText.matchAll(
              /<(script|link|img|source|audio)\b([^>]+)>/giu,
            )) {
              const raw = attrs.match(/\b(?:src|href)="([^"]+)"/u)?.[1];
              if (
                !raw ||
                (tag === "link" &&
                  !/\brel="(?:stylesheet|modulepreload|manifest|icon)"/u.test(
                    attrs,
                  ))
              )
                continue;
              const target = resolve(raw, path);
              if (
                target &&
                (builtAsset.test(target) ||
                  target.startsWith("/learning-media/") ||
                  target.startsWith("/app"))
              )
                dependencies.push(target);
            }
          } else {
            for (const [, raw] of bodyText.matchAll(
              /["'`]((?:\.\/|\/_astro\/)[a-zA-Z0-9_.-]+\.(?:js|css))["'`]/gu,
            )) {
              const target = resolve(raw, path);
              if (target && builtAsset.test(target)) dependencies.push(target);
            }
          }
          return {
            asset: { path, bytes: body.length, sha256: sha(body), type },
            dependencies,
          };
        })(),
      );
    return cached.get(path);
  }
  async function projection(paths) {
    const found = new Map();
    const pending = [...paths];
    for (const path of pending) {
      if (found.has(path)) continue;
      const { asset, dependencies } = await describe(path);
      found.set(path, asset);
      pending.push(...dependencies);
    }
    return [...found.values()].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    );
  }
  const packs = [];
  async function pack(meta, paths) {
    const id = sha(meta.kind + "\n" + (meta.openPath ?? meta.path)).slice(
      0,
      24,
    );
    const indexed = await search?.(meta, id);
    if (indexed) {
      for (const path of [indexed.path, ...indexed.files])
        urls.set(path, path.slice(1));
      paths.push(indexed.path, ...indexed.files);
    }
    const files = (await projection(paths)).filter(
      ({ path }) => !path.startsWith("/app"),
    );
    const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
    const revision = sha(JSON.stringify(files)).slice(0, 24);
    const json = JSON.stringify({ version: 1, id, revision, files });
    const path = "/offline-packs/" + id + ".json";
    await writeFile(join(root, path.slice(1)), json);
    packs.push({
      ...meta,
      id,
      ...(indexed ? { search: indexed.path } : {}),
      revision,
      pathToManifest: path,
      sha256: sha(json),
      manifestBytes: Buffer.byteLength(json),
      bytes,
      files: files.length,
    });
  }
  if (release) {
    const printFiles = [...urls.keys()].filter((path) =>
      /^\/print-data\/(?:catalog|[1-9]\d*)\.json$/u.test(path),
    );
    if (grading && printFiles.length)
      await pack(
        {
          kind: "print-index",
          title: "Teaching materials index",
          path: "/en/teachers/print/",
          release,
          language: "und",
          revisions: [],
        },
        ["/en/teachers/print/", ...printFiles],
      );
    for (const group of education) {
      const base = new URL(group.path, localOrigin).pathname;
      const pages = [...urls.keys()].filter(
        (path) =>
          path.endsWith(base) &&
          new RegExp("^/" + localized + "(?:curricula|exams)/$", "u").test(
            path,
          ),
      );
      await pack(
        {
          kind: "education",
          title: group.title,
          path: base,
          openPath: group.path,
          release,
          language: "und",
          revisions: group.revisions,
        },
        [...pages, ...group.tags.map((hash) => `/education-data/${hash}.json`)],
      );
    }
    for (const [path, file] of urls.entries()) {
      const match = experiment.exec(path);
      if (!match) continue;
      const html = (await source(file)).toString("utf8");
      const id = /data-lab-pack="(experiment:[a-z0-9-]+@[1-9]\d*)"/u.exec(
        html,
      )?.[1];
      const language = /data-lab-language="([a-zA-Z0-9-]+)"/u.exec(html)?.[1];
      if (!id || !language)
        throw new Error("Laboratory download lacks an exact material identity");
      if (match[1] !== (language === "ko" ? "ko" : "en")) continue;
      await pack(
        {
          kind: "experiment",
          title: titleOf(html, id),
          path,
          language,
          release,
          revisions: [id],
        },
        [path],
      );
    }
    // The caller supplies a release only after the static publisher admits it to the
    // active channel. The current public build has no published learning release.
    for (const [path, file] of urls.entries()) {
      const match = textbook.exec(path);
      if (!match) continue;
      const html = (await source(file)).toString("utf8");
      const rootCourse = path.slice(0, -"textbook/".length);
      const units = [...urls.keys()].filter(
        (url) => url.startsWith(rootCourse + "units/") && url.endsWith("/"),
      );
      if (!units.length) continue;
      const linked = new Set();
      for (const unit of units) {
        const body = (await source(urls.get(unit))).toString("utf8");
        for (const [, href] of body.matchAll(
          /href="([^"]+\/concepts\/[^"#]+)"/gu,
        )) {
          const target = resolve(href, unit);
          if (target) linked.add(target);
        }
      }
      const material =
        html.match(/<h1\b([^>]*\bdata-offline-material\b[^>]*)>/u)?.[1] ?? "";
      await pack(
        {
          kind: "textbook",
          title: titleOf(html, decodeURIComponent(match[2])),
          path,
          language: material.match(/\blang="([^"]+)"/u)?.[1] ?? "und",
          curriculum: material.match(
            /\bdata-offline-curriculum="([^"]+)"/u,
          )?.[1],
          courseRevision: material.match(
            /\bdata-offline-course-revision="([^"]+)"/u,
          )?.[1],
          release,
          course: decodeURIComponent(match[2]),
          revisions: [
            ...new Set(
              units.flatMap(
                (unit) => unit.match(/\/revisions\/(\d+)\/$/u)?.[1] ?? [],
              ),
            ),
          ],
        },
        [path, ...units, ...linked],
      );
    }
    if (question) {
      const approved = [...urls.keys()].filter((path) =>
        /^\/(?:question-bank\/(?:catalog\.json|pages\/\d+\.json|items\/(?:\d+|shared-\d+|exam-\d+)\/)|grading-bank\/(?:feedback\/\d+(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?\/|(?:models|hints)\/\d+\.json))$/u.test(
          path,
        ),
      );
      // Grading projection already rejects protected policies. Fail closed if a future
      // publisher puts one in the review artifacts.
      for (const path of approved.filter((url) =>
        url.startsWith("/grading-bank/models/"),
      )) {
        const bundle = JSON.parse(await source(urls.get(path)));
        if (bundle.policies.some(({ policy }) => policy.reveal === "protected"))
          throw new Error("Protected grading policy in offline review release");
      }
      for (const [path, file] of urls.entries()) {
        if (!new RegExp("^/" + localized + "practice/$", "u").test(path))
          continue;
        const html = (await source(file)).toString("utf8");
        const media = [...urls.keys()].filter(
          (url) => url.startsWith("/learning-media/") && !url.endsWith(".json"),
        );
        await pack(
          {
            kind: "practice",
            title: titleOf(html, "Practice"),
            path,
            release,
            language: html.match(/<html lang="([^"]+)"/u)?.[1] ?? "ko",
            revisions: [],
          },
          [path, ...approved, ...media],
        );
      }
    }
    if (grading) {
      const graph = [...urls.keys()].filter((url) =>
        url.startsWith("/knowledge-data/"),
      );
      for (const [path, file] of urls.entries()) {
        if (
          !new RegExp("^/" + localized + "knowledge/$", "u").test(path) ||
          !graph.length
        )
          continue;
        const html = (await source(file)).toString("utf8");
        await pack(
          {
            kind: "knowledge",
            title: titleOf(html, "Knowledge"),
            path,
            release,
            language: html.match(/<html lang="([^"]+)"/u)?.[1] ?? "ko",
            revisions: [],
          },
          [
            path,
            path.replace(/knowledge\/$/u, "my-learning/pathways/"),
            ...graph,
          ],
        );
      }
    }
  }
  const catalogPath = "/offline-catalog.json";
  const catalog = JSON.stringify({
    version: 1,
    channel: review ? "review" : "public",
    packs,
  });
  await writeFile(join(root, catalogPath.slice(1)), catalog);
  urls.set(catalogPath, catalogPath.slice(1));
  const shell = await projection([
    ...[...urls.keys()].filter(
      (path) => shellPage.test(path) && !path.includes("/pathways/"),
    ),
    catalogPath,
    "/app.webmanifest",
    "/app-icon-192.png",
    "/app-icon-512.png",
  ]);
  if (!shell.some(({ path }) => path === "/offline/"))
    throw new Error("Missing offline start page");
  const worker = await readFile(
    new URL("../apps/web/src/offline/worker.js", import.meta.url),
    "utf8",
  );
  const version = sha(worker + JSON.stringify(shell)).slice(0, 24);
  await writeFile(
    join(root, "service-worker.js"),
    worker.replace(
      "/* OFFLINE_BUILD */ null",
      JSON.stringify({ version, shell, catalogPath }),
    ),
  );
  return {
    version,
    shell: shell.length,
    packs: packs.length,
    bytes: shell.reduce((sum, file) => sum + file.bytes, 0),
  };
}
