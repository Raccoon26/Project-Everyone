const build = /* OFFLINE_BUILD */ null;
const {
  caches,
  crypto,
  fetch,
  Response,
  DOMException,
  AbortController,
  TextDecoder,
} = globalThis;
const shellPrefix = "pe15-shell-";
const shellName = shellPrefix + build.version;
const indexName = "pe15-downloads";
const contentsName = "pe15-content";
const origin = globalThis.location.origin;
const jobURL = (id) => origin + "/__pe15/pack/" + id;
const blobURL = (sha256) => origin + "/__pe15/content/" + sha256;
const shellIndex = origin + "/__pe15/shell";
const shellPaths = new Set(build.shell.map(({ path }) => path));
const fingerprint = /^[a-f0-9]{64}$/u;
const packID = /^[a-f0-9]{24}$/u;
const localPath = /^\/(?:[a-z]{2,3}(?:-[a-z]{4})?\/)?offline\/$/u;
const searchPage = /^\/(?:[a-z]{2,3}(?:-[a-z]{4})?\/)?search\/$/u;
const searchAsset =
  /^\/search-data\/(?:[a-f0-9]{64}|pack-[a-f0-9]{24}-[a-f0-9]{24})\.json$/u;
const educationAsset = /^\/education-data\/[a-f0-9]{64}\.json$/u;
const printAsset = /^\/print-data\/(?:catalog|[1-9]\d*)\.json$/u;
const printPage = /^\/(?:[a-z]{2,3}(?:-[a-z]{4})?\/)?teachers\/print\/$/u;
const educationPage =
  /^\/(?:[a-z]{2,3}(?:-[a-z]{4})?\/)?(?:curricula|exams)\/$/u;
const labPage = /^\/(?:en|ko)\/laboratory\/[a-z0-9][a-z0-9-]*\/[1-9]\d*\/$/u;
const privatePath = /(?:^|\/)(?:api|login|account|admin|__pe15)(?:\/|$)/iu;
const assetPath =
  /^\/(?:_astro\/[a-z0-9_.-]+\.(?:js|css|png|webp)|learning-media\/[a-z0-9_.-]+|question-bank\/(?:catalog\.json|pages\/\d+\.json|items\/(?:\d+|shared-\d+|exam-\d+)\/)|grading-bank\/(?:feedback\/\d+(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?\/|(?:models|hints)\/\d+\.json)|knowledge-data\/[a-z0-9-]+\.json|(?:[a-z]{2,3}(?:-[a-z]{4})?\/)?(?:practice\/|knowledge\/|my-learning\/pathways\/|(?:courses|concepts)\/(?:[^/]+\/)+))$/iu;
const encodedSizeLimit = 25 * 1024 * 1024;
const active = new Map();
let operations = Promise.resolve();
let routes;

async function sha(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function readExact(response, size) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("missing-body");
  const bytes = new Uint8Array(size);
  let offset = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      if (next.value.length + offset > size) throw new Error("integrity");
      bytes.set(next.value, offset);
      offset += next.value.length;
    }
    if (offset !== size) throw new Error("integrity");
    return bytes;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function checked(response, asset) {
  if (!response || !response.ok || response.status !== 200)
    throw new Error("unavailable");
  const bytes = await readExact(response, asset.bytes);
  if ((await sha(bytes)) !== asset.sha256) throw new Error("integrity");
  return bytes;
}

async function fetchAsset(file, signal) {
  const response = await fetch(file.path, {
    signal,
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    headers: { "X-PE-Offline-Static": "1" },
  });
  if (
    response.redirected ||
    new URL(response.url).origin !== origin ||
    /(?:^|,)\s*(?:private|no-store)\b/iu.test(
      response.headers.get("Cache-Control") ?? "",
    ) ||
    response.headers.has("WWW-Authenticate")
  )
    throw new Error("non-public");
  const bytes = await checked(response, file);
  return new Response(bytes, {
    headers: { "Content-Type": file.type, "X-Content-Type-Options": "nosniff" },
  });
}

async function prime() {
  const cache = await caches.open(shellName);
  try {
    for (let offset = 0; offset < build.shell.length; offset += 6) {
      const group = await Promise.allSettled(
        build.shell
          .slice(offset, offset + 6)
          .map(async (file) => cache.put(file.path, await fetchAsset(file))),
      );
      const failed = group.find(({ status }) => status === "rejected");
      if (failed) throw failed.reason;
    }
    await cache.put(shellIndex, new Response(JSON.stringify(build.shell)));
  } catch (error) {
    await caches.delete(shellName);
    throw error;
  }
}
globalThis.addEventListener("install", (event) => event.waitUntil(prime()));
globalThis.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const windows = await globalThis.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      // A version adopted with open tabs retains old hashed page dependencies.
      if (!windows.length) await pruneShells();
      await globalThis.clients.claim();
    })(),
  );
});

async function pruneShells() {
  for (const name of await caches.keys()) {
    if (name.startsWith(shellPrefix) && name !== shellName)
      await caches.delete(name);
  }
}
async function documents() {
  const cache = await caches.open(indexName);
  const values = await Promise.all(
    (await cache.keys()).map((key) =>
      cache.match(key).then((response) => response.json()),
    ),
  );
  return values;
}
async function save(document) {
  const cache = await caches.open(indexName);
  await cache.put(jobURL(document.id), new Response(JSON.stringify(document)));
}
async function catalog() {
  const cached = await caches.open(shellName);
  const asset = build.shell.find(({ path }) => path === build.catalogPath);
  const value = await checked(await cached.match(build.catalogPath), asset);
  return JSON.parse(new TextDecoder().decode(value));
}
async function openManifest(pack, signal) {
  const type = "application/json; charset=utf-8";
  const file = {
    path: pack.pathToManifest,
    bytes: pack.manifestBytes,
    sha256: pack.sha256,
    type,
  };
  if (
    file.path !== "/offline-packs/" + pack.id + ".json" ||
    !packID.test(pack.id) ||
    !fingerprint.test(file.sha256) ||
    !Number.isInteger(file.bytes) ||
    file.bytes < 1 ||
    file.bytes > 2 * 1024 * 1024
  )
    throw new Error("integrity");
  const data = await (await fetchAsset(file, signal)).json();
  if (
    data.version !== 1 ||
    data.id !== pack.id ||
    data.revision !== pack.revision ||
    !Array.isArray(data.files) ||
    data.files.length !== pack.files ||
    new Set(data.files.map(({ path }) => path)).size !== data.files.length
  )
    throw new Error("integrity");
  let sum = 0;
  for (const entry of data.files) {
    const url = new URL(entry.path, origin);
    if (
      !(
        assetPath.test(entry.path) ||
        searchAsset.test(entry.path) ||
        printAsset.test(entry.path) ||
        printPage.test(entry.path) ||
        educationAsset.test(entry.path) ||
        educationPage.test(entry.path) ||
        labPage.test(entry.path)
      ) ||
      url.origin !== origin ||
      url.pathname !== entry.path ||
      url.search ||
      url.hash ||
      privatePath.test(entry.path) ||
      !fingerprint.test(entry.sha256) ||
      !Number.isInteger(entry.bytes) ||
      entry.bytes < 1 ||
      entry.bytes > encodedSizeLimit ||
      !/^(?:text\/(?:html|css|javascript)|application\/json|image\/(?:png|webp|jpeg|avif)|audio\/wav)(?:; charset=utf-8)?$/u.test(
        entry.type,
      )
    )
      throw new Error("integrity");
    sum += entry.bytes;
  }
  if (sum !== pack.bytes || !data.files.some(({ path }) => path === pack.path))
    throw new Error("integrity");
  return data.files;
}

function enqueue(work) {
  const ordered = operations.then(work);
  operations = ordered.catch(() => undefined);
  return ordered;
}
async function pruneContents() {
  const keep = new Set();
  for (const pack of await documents()) {
    for (const file of [
      ...(pack.ready?.files ?? []),
      ...(pack.pending?.files ?? []),
    ])
      keep.add(blobURL(file.sha256));
  }
  const blobs = await caches.open(contentsName);
  for (const key of await blobs.keys())
    if (!keep.has(key.url)) await blobs.delete(key);
}

async function runDownload(id, signal, port) {
  const pack = (await catalog()).packs.find((item) => item.id === id);
  if (!pack) throw new Error("unavailable");
  const previous = (await documents()).find((item) => item.id === id) ?? { id };
  let job = previous;
  const blobs = await caches.open(contentsName);
  try {
    signal.throwIfAborted();
    const files =
      previous.pending?.revision === pack.revision
        ? previous.pending.files
        : previous.ready?.revision === pack.revision
          ? previous.ready.files
          : await openManifest(pack, signal);
    job = {
      ...previous,
      meta: pack,
      state: "partial",
      pending: { revision: pack.revision, files },
    };
    await save(job);
    const estimate = await globalThis.navigator.storage
      ?.estimate?.()
      .catch(() => undefined);
    let missing = 0;
    const unique = new Map(files.map((file) => [file.sha256, file]));
    for (const file of unique.values())
      if (!(await blobs.match(blobURL(file.sha256)))) missing += file.bytes;
    if (
      estimate?.quota !== undefined &&
      estimate.usage !== undefined &&
      estimate.quota - estimate.usage < missing
    )
      throw new DOMException(
        "Insufficient storage quota",
        "QuotaExceededError",
      );
    let bytes = 0;
    for (const file of files) {
      signal.throwIfAborted();
      const key = blobURL(file.sha256);
      const cached = await blobs.match(key);
      let valid = false;
      if (cached) {
        try {
          await checked(cached, file);
          valid = true;
        } catch {
          await blobs.delete(key);
        }
      }
      if (!valid) await blobs.put(key, await fetchAsset(file, signal));
      bytes += file.bytes;
      port.postMessage({ progress: bytes, total: pack.bytes });
    }
    signal.throwIfAborted();
    await save({
      id,
      meta: pack,
      state: "complete",
      ready: {
        revision: pack.revision,
        files,
        updated: Date.now(),
        search: pack.search,
      },
    });
    routes = undefined;
    // Old completed data remains usable until the replacement metadata is committed.
    await pruneContents();
  } catch (error) {
    const reason = signal.aborted
      ? "paused"
      : error.name === "QuotaExceededError"
        ? "quota"
        : ["integrity", "non-public"].includes(error.message)
          ? "integrity"
          : "retry";
    await save({ ...job, meta: pack, state: reason }).catch(() => undefined);
    throw new Error(reason, { cause: error });
  }
}

async function list() {
  const index = await documents();
  const current = await catalog().catch(() => ({
    packs: [],
    channel: "unknown",
  }));
  const all = new Map(
    current.packs.map((pack) => [pack.id, { ...pack, state: "available" }]),
  );
  for (const job of index) {
    const entry = all.get(job.id) ?? job.meta;
    all.set(job.id, {
      ...entry,
      saved: job.ready?.revision,
      state: active.has(job.id) ? "running" : job.state,
      outdated: Boolean(job.ready && job.ready.revision !== entry?.revision),
    });
  }
  return {
    version: build.version,
    channel: current.channel,
    packs: [...all.values()],
  };
}

globalThis.addEventListener("message", (event) => {
  const port = event.ports[0];
  const client = event.source?.url && new URL(event.source.url);
  if (
    !port ||
    !client ||
    client.origin !== origin ||
    (!localPath.test(client.pathname) && !searchPage.test(client.pathname))
  )
    return;
  const { action, id, ids } = event.data ?? {};
  const work = (async () => {
    if (searchPage.test(client.pathname)) {
      if (action !== "search-downloads") throw new Error("unavailable");
      const pinned = await published();
      const current = await catalog().catch(() => ({ packs: [] }));
      const versions = new Map(
        current.packs.map((pack) => [pack.id, pack.revision]),
      );
      const picked = new Map();
      let unavailable = 0;
      for (const job of await documents()) {
        if (!job.ready) continue;
        const search = job.ready.search;
        if (!search || !pinned.has(search) || !searchAsset.test(search)) {
          unavailable++;
          continue;
        }
        const key =
          job.meta.kind +
          ":" +
          (job.meta.kind === "experiment"
            ? job.meta.path
            : (job.meta.course ?? ""));
        const selected = picked.get(key);
        const preferred =
          job.meta.path.split("/")[1] === client.pathname.split("/")[1];
        if (!selected || preferred)
          picked.set(key, {
            path: search,
            outdated:
              versions.has(job.id) &&
              versions.get(job.id) !== job.ready.revision,
          });
      }
      return { downloads: [...picked.values()], unavailable };
    }
    if (action === "list") return list();
    if (action === "pause" && packID.test(id)) {
      active.get(id)?.abort();
      return;
    }
    if (action === "download" && packID.test(id)) {
      if (active.has(id)) throw new Error("running");
      const controller = new AbortController();
      active.set(id, controller);
      try {
        await enqueue(() => runDownload(id, controller.signal, port));
      } finally {
        active.delete(id);
      }
      return;
    }
    if (
      action === "delete" &&
      Array.isArray(ids) &&
      ids.length <= 100 &&
      ids.every((item) => packID.test(item))
    ) {
      for (const item of ids) active.get(item)?.abort();
      return enqueue(async () => {
        const index = await caches.open(indexName);
        for (const item of ids) await index.delete(jobURL(item));
        routes = undefined;
        await pruneContents();
      });
    }
    if (action === "cancel" && packID.test(id)) {
      active.get(id)?.abort();
      return enqueue(async () => {
        const prior = (await documents()).find((item) => item.id === id);
        if (prior?.ready)
          await save({
            id,
            meta: prior.meta,
            state: "complete",
            ready: prior.ready,
          });
        else await (await caches.open(indexName)).delete(jobURL(id));
        await pruneContents();
      });
    }
    if (action === "activate") {
      await globalThis.skipWaiting();
      return;
    }
    if (action === "prune") {
      const sourceId = event.source.id;
      return enqueue(async () => {
        // A closed window can remain visible to the worker during browser teardown.
        for (const wait of [0, 100, 250, 500]) {
          if (wait)
            await new Promise((resolve) =>
              globalThis.setTimeout(resolve, wait),
            );
          const windows = await globalThis.clients.matchAll({
            type: "window",
            includeUncontrolled: true,
          });
          if (windows.every(({ id }) => id === sourceId)) return pruneShells();
        }
        throw new Error("tabs");
      });
    }
    throw new Error("unavailable");
  })();
  event.waitUntil(
    work
      .then(
        (value) => port.postMessage({ ok: true, value }),
        (error) => port.postMessage({ ok: false, error: error.message }),
      )
      .finally(() => port.close()),
  );
});

async function published() {
  if (!routes)
    routes = (async () => {
      const result = new Map();
      for (const state of (await documents())
        .filter((item) => item.ready)
        .sort((a, b) => b.ready.updated - a.ready.updated)) {
        // Shared unversioned directories cannot be mixed between revisions.
        if (
          state.ready.files.some(
            (file) =>
              result.has(file.path) &&
              result.get(file.path).sha256 !== file.sha256,
          )
        )
          continue;
        for (const file of state.ready.files) result.set(file.path, file);
      }
      return result;
    })().catch((error) => {
      routes = undefined;
      throw error;
    });
  return routes;
}

function audioRange(response, range, size) {
  const match = /^bytes=(\d*)-(\d*)$/u.exec(range);
  const start = match?.[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match?.[2]));
  const end =
    match?.[1] && match?.[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (
    !match ||
    (!match[1] && !match[2]) ||
    !Number.isSafeInteger(start) ||
    start > end ||
    start < 0 ||
    start >= size
  )
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": "bytes */" + size },
    });
  return response.blob().then(
    (file) =>
      new Response(file.slice(start, end + 1, file.type), {
        status: 206,
        headers: {
          "Content-Type": file.type,
          "Content-Range": `bytes ${start}-${end}/${size}`,
          "Accept-Ranges": "bytes",
          "Content-Length": String(end - start + 1),
        },
      }),
  );
}

async function offline(request, path) {
  const shell = await caches.open(shellName);
  if (shellPaths.has(path)) {
    const file = build.shell.find((asset) => asset.path === path);
    try {
      const data = await checked(await shell.match(path), file);
      return new Response(data, {
        headers: {
          "Content-Type": file.type,
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      // A navigation can still open the dedicated fallback after a single damaged asset.
      if (request.mode !== "navigate") return Response.error();
    }
  }
  if (path.startsWith("/_astro/")) {
    for (const name of await caches.keys()) {
      if (!name.startsWith(shellPrefix) || name === shellName) continue;
      const previous = await caches.open(name);
      try {
        const files = await (await previous.match(shellIndex))?.json();
        const asset = files?.find((candidate) => candidate.path === path);
        if (
          !asset ||
          !fingerprint.test(asset.sha256) ||
          !Number.isInteger(asset.bytes) ||
          asset.bytes < 1 ||
          asset.bytes > encodedSizeLimit
        )
          continue;
        const data = await checked(await previous.match(path), asset);
        return new Response(data, {
          headers: {
            "Content-Type": asset.type,
            "X-Content-Type-Options": "nosniff",
          },
        });
      } catch {
        /* An invalid previous asset is never served. */
      }
    }
  }
  const file = (await published()).get(path);
  if (file) {
    const cache = await caches.open(contentsName);
    try {
      const data = await checked(await cache.match(blobURL(file.sha256)), file);
      const response = new Response(data, {
        headers: {
          "Content-Type": file.type,
          "X-Content-Type-Options": "nosniff",
        },
      });
      const range = request.headers.get("Range");
      return range && file.type === "audio/wav"
        ? audioRange(response, range, file.bytes)
        : response;
    } catch {
      /* A later retry re-validates the missing or damaged file. */
    }
  }
  if (request.mode === "navigate") {
    const prefix = path.match(/^\/[a-z]{2,3}(?:-[a-z]{4})?\//u)?.[0];
    for (const fallback of [
      prefix ? prefix + "offline/" : "/offline/",
      "/offline/",
    ]) {
      const asset = build.shell.find(({ path }) => path === fallback);
      if (!asset) continue;
      try {
        const data = await checked(await shell.match(fallback), asset);
        return new Response(data, {
          headers: { "Content-Type": asset.type, "X-PE-Offline-Fallback": "1" },
        });
      } catch {
        /* Try the default language. */
      }
    }
    return new Response("Offline · Project Everyone", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  return Response.error();
}

globalThis.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== origin ||
    privatePath.test(url.pathname) ||
    !(
      request.mode === "navigate" ||
      shellPaths.has(url.pathname) ||
      assetPath.test(url.pathname) ||
      labPage.test(url.pathname) ||
      educationAsset.test(url.pathname) ||
      printAsset.test(url.pathname) ||
      searchAsset.test(url.pathname)
    )
  )
    return;
  event.respondWith(
    (async () => {
      if (
        globalThis.navigator.onLine === false ||
        (searchAsset.test(url.pathname) &&
          url.searchParams.get("saved") === "1")
      )
        return offline(request, url.pathname);
      try {
        const response = await fetch(request);
        if (response.status !== 404 || request.mode === "navigate")
          return response;
        // An older, still-open tab may request an immutable bundle removed by a deploy.
        if (!url.pathname.startsWith("/_astro/")) return response;
      } catch {
        /* Offline fallback only serves the checked, explicitly registered files. */
      }
      return offline(request, url.pathname);
    })(),
  );
});
