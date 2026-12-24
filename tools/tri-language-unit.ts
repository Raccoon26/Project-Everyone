import { foundationLookup } from "./tri-language-foundations.ts";
import { matchingFocus } from "./tri-language-focus.ts";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  mkdirSync,
  statSync,
} from "node:fs";
import { resolve } from "node:path";
import { editorialWorkspace } from "../infrastructure/editorial/workspace.ts";
import { change } from "../packages/content-schema/src/editorial.ts";
import {
  identity,
  type ContentRecord,
  type Registry,
} from "../packages/content-schema/src/model.ts";
import { validateRegistry } from "../packages/content-schema/src/validation.ts";
import { translationProblems } from "../packages/content-schema/src/translation.ts";

const actor = "tri-language-author";
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const store = resolve(".content-store");
const root = resolve(store, "tri-language");
const path = resolve(root, "authoring", process.argv[2] ?? "");
const original = resolve(store, "dev20-authoring", "editorial.sqlite");
const staged = resolve(root, "questions.sqlite");
function regular(file: string) {
  if (
    realpathSync(file) !== file ||
    !lstatSync(file).isFile() ||
    lstatSync(file).nlink !== 1
  )
    throw new Error("Use a local, unlinked regular file");
}
for (const dir of [store, root, resolve(root, "authoring")])
  if (realpathSync(dir) !== dir) throw new Error("Unexpected directory");
if (
  !/^math-[a-z0-9-]+\.json$/u.test(process.argv[2] ?? "") ||
  !["check", "register"].includes(process.argv[3] ?? "")
)
  throw new Error(
    "Provide a private math lesson filename and check or register",
  );
for (const file of [path, original, staged]) regular(file);
if (statSync(path).size > 1024 * 1024) throw new Error("Split material input");
const input = JSON.parse(readFileSync(path, "utf8")) as {
  unit: string;
  authoredOn: string;
  materials: string[][];
  drawings?: Record<string, Record<string, unknown>>;
  pendingMedia?: string[];
};
if (
  !/^unit:[a-z0-9-]+@[1-9]\d*$/u.test(input.unit) ||
  input.materials.length > 80 ||
  !input.materials.length
)
  throw new Error("Provide exact unit and bounded material list");
const config = JSON.parse(
  readFileSync("docs/content/production-plan.json", "utf8"),
).activeProduction;
const focus = JSON.parse(readFileSync("docs/content/math-focus.json", "utf8"));
const priorCheck =
  process.argv[3] === "check" &&
  focus.history.some(
    (row: { unit: string; state: string }) =>
      row.unit === input.unit && row.state === "UNIT_COMPLETE",
  );
if (
  (!priorCheck && config.unit !== input.unit) ||
  config.discipline !== "discipline:01"
)
  throw new Error("Use only the active math unit");
const [unitId, rev] = input.unit.split("@");
const db = new DatabaseSync(original, { readOnly: true });
const stage = new DatabaseSync(staged, { readOnly: true });
try {
  db.exec("BEGIN");
  stage.exec("BEGIN");
  const get = foundationLookup(db);
  const latest = db.prepare(
    "SELECT body FROM records WHERE id=? ORDER BY revision DESC LIMIT 1",
  );
  const fetch = (id: string, revision?: number): ContentRecord => {
    const result = get.get(id, revision);
    if (!result) throw new Error("Missing dependency " + id);
    return JSON.parse(String(result.body));
  };
  const unit = fetch(unitId!, Number(rev));
  if (
    identity(fetch(unit.id)) !== input.unit ||
    !matchingFocus({ ...config, unit: input.unit }, unit)
  )
    throw new Error("Focus changed");
  const control = (name: string) =>
    JSON.parse(
      String(
        db
          .prepare("SELECT json_extract(body,?) v FROM controls WHERE slot=1")
          .get("$." + name)?.v,
      ),
    );
  const header = {
    schemaVersion: 2 as const,
    locales: control("locales"),
    countries: control("countries"),
    subdivisions: control("subdivisions"),
    licenses: control("licenses"),
  };
  const records: ContentRecord[] = [];
  const sources: Registry["sources"] = [];
  const rights: Registry["rights"] = [];
  const deps = new Map<string, ContentRecord>();
  function depend(record: ContentRecord) {
    if (deps.has(identity(record))) return;
    if (
      deps.size >= 1024 ||
      ["WITHDRAWN", "ARCHIVED", "DEPRECATED"].includes(record.state)
    )
      throw new Error("Unavailable or oversized dependency window");
    deps.set(identity(record), record);
  }
  const packet = get.lesson(unit.id);
  for (const r of packet) {
    const target = { id: r.id, revision: r.revision };
    const suffix = hash(identity(target)).slice(0, 20);
    const sourceId = "source:tri-foundation-" + suffix;
    depend(r);
    records.push(r);
    sources.push({
      id: sourceId,
      target,
      type: "original",
      title: r.title,
      author: actor,
      publisher: "Project Everyone",
      locator: "urn:project-everyone:" + r.id,
      publishedOn: r.createdOn,
      accessedOn: r.changedOn,
    });
    rights.push({
      id: "rights:tri-foundation-" + suffix,
      sourceId,
      target,
      licenseId: "license:dev21-original-pending",
      holder: "Project Everyone",
      attribution: "Author review pending",
      verified: false,
      education: false,
      modify: false,
      redistribute: false,
    });
  }
  depend(unit);
  const originalItems = unit.links.filter((link) => link.role === "question");
  const pending = new Set(input.pendingMedia ?? []);
  if (pending.size !== (input.pendingMedia?.length ?? 0))
    throw new Error("Duplicate media hold");
  if (!originalItems.length && !packet.length)
    throw new Error("Expected explicit baseline questions");
  // A unit index can lag an interrupted workflow. Never admit the older subset.
  const waiting = stage
    .prepare(
      "SELECT b.id FROM bundles b WHERE b.discipline=? AND NOT EXISTS(SELECT 1 FROM exclusions x WHERE x.id=b.id) AND NOT EXISTS(SELECT 1 FROM verified_drafts v WHERE v.id=b.id) LIMIT 1",
    )
    .get(config.discipline);
  if (waiting)
    throw new Error(
      "Verify the staged subject before registering " + String(waiting.id),
    );
  const incoming = stage
    .prepare(
      "SELECT b.id,b.origin,b.records,v.digest FROM unit_questions u JOIN bundles b ON u.question_id=b.id JOIN verified_drafts v ON b.id=v.id WHERE u.unit_id=? AND NOT EXISTS(SELECT 1 FROM exclusions x WHERE x.id=b.id) ORDER BY b.id LIMIT 81",
    )
    .all(unit.id);
  if (!incoming.length || incoming.length > 80)
    throw new Error("Select a bounded, nonempty unit");
  let originals = 0,
    completions = 0;
  for (const row of incoming) {
    if (hash(String(row.records)) !== row.digest)
      throw new Error("Recheck changed submission " + String(row.id));
    const batch = JSON.parse(String(row.records)) as Pick<
      Registry,
      "records" | "sources" | "rights"
    >;
    const q =
      batch.records.find((r) => r.id === row.id) ?? fetch(String(row.id));
    if (
      !q.links.some(
        (l) =>
          l.role === "unit" &&
          l.target.id === unit.id &&
          (identity(l.target) === input.unit ||
            (row.origin === "completion" &&
              originalItems.some(
                (item) => identity(item.target) === identity(q),
              ))),
      )
    )
      throw new Error("Revision mismatch " + q.id);
    if (row.origin === "completion") {
      depend(q);
      completions++;
    } else originals++;
    for (const key of (
      batch as { retained?: { id: string; revision: number }[] }
    ).retained ?? []) {
      const record = fetch(key.id, key.revision);
      if (
        identity(fetch(key.id)) !== identity(record) ||
        record.kind !== "translation"
      )
        throw new Error("Existing translation changed");
      depend(record);
    }
    records.push(...batch.records);
    sources.push(...batch.sources);
    rights.push(...batch.rights);
  }
  for (const link of originalItems) {
    const source = fetch(link.target.id, link.target.revision);
    if (!deps.has(identity(source))) {
      if (
        !pending.delete(identity(source)) ||
        !source.links.some((l) => l.role === "media")
      )
        throw new Error("Missing exact source completion " + identity(source));
      continue;
    }
    if (
      !records.some(
        (r) =>
          r.kind === "translation" &&
          r.links.some(
            (l) =>
              l.role === "original" && identity(l.target) === identity(source),
          ),
      )
    )
      throw new Error("No explicit localized question " + identity(source));
  }
  if (pending.size) throw new Error("Stale media hold");
  if (new Set(incoming.map((row) => row.id)).size !== incoming.length)
    throw new Error("Duplicate package");
  const localizedSources = new Set(
    records
      .filter((r) => r.kind === "translation")
      .map(
        (row) =>
          identity(row.links.find((link) => link.role === "original")!.target) +
          "/" +
          row.locale,
      ),
  );
  for (const question of [...deps.values(), ...records].filter(
    (r) => r.kind === "question" && incoming.some((x) => x.id === r.id),
  )) {
    for (const locale of ["ko", "ja", "en"]) {
      if (question.locale === locale) continue;
      const keys = [
        question,
        ...question.links
          .filter((l) =>
            ["answer", "solution", "hint", "media"].includes(l.role),
          )
          .map(
            (l) =>
              records.find((r) => identity(r) === identity(l.target)) ??
              fetch(l.target.id, l.target.revision),
          ),
      ];
      for (const item of keys)
        if (
          !localizedSources.has(identity(item) + "/" + locale) &&
          ![...deps.values()].some(
            (other) =>
              other.kind === "translation" &&
              other.locale === locale &&
              other.links.some(
                (link) =>
                  link.role === "original" &&
                  identity(link.target) === identity(item),
              ),
          )
        )
          throw new Error(
            "Missing localized dependency " + identity(item) + "/" + locale,
          );
    }
  }
  function closeReferences() {
    const pending = [...deps.values(), ...records];
    if (pending.length > 1024) throw new Error("Split submission");
    const seen = new Set(pending.map(identity));
    for (let i = 0; i < pending.length; i++) {
      const row = pending[i]!;
      const refs = [
        ...row.links.map((link) => link.target),
        ...(row.previous ? [row.previous] : []),
        ...row.disciplines.map((id) => {
          const r = fetch(id);
          return { id: r.id, revision: r.revision };
        }),
      ];
      for (const ref of refs) {
        if (seen.has(identity(ref))) continue;
        const r = fetch(ref.id, ref.revision);
        depend(r);
        seen.add(identity(r));
        pending.push(r);
      }
    }
  }
  closeReferences();
  const exactTranslation = db.prepare(
    "SELECT body FROM records WHERE kind='translation' AND json_extract(body,'$.links[0].target.id')=? AND json_extract(body,'$.links[0].target.revision')=? AND locale=? ORDER BY revision DESC LIMIT 1",
  );
  const drawings = new Map(Object.entries(input.drawings ?? {}));
  for (const [ref, variants] of drawings) {
    const src = deps.get(ref);
    if (
      src?.kind !== "diagram" ||
      !src.data.drawing ||
      !unit.links.some(
        (l) => l.role === "media" && identity(l.target) === ref,
      ) ||
      Object.keys(variants).sort().join(",") !== "en,ja"
    )
      throw new Error("Require both exact diagram variants");
  }
  for (const row of input.materials) {
    const src = deps.get(row[0]!);
    if (src?.kind !== "diagram") continue;
    for (const [locale, index] of [
      ["ja", 2],
      ["en", 4],
    ] as const) {
      const existing = records.find(
        (r) =>
          r.kind === "translation" &&
          r.locale === locale &&
          r.links.some(
            (link) =>
              link.role === "original" &&
              identity(link.target) === identity(src),
          ),
      );
      if (!existing) continue;
      if (
        row[index] ||
        row[index - 1] ||
        JSON.stringify(existing.data.questionDrawing) !==
          JSON.stringify(drawings.get(identity(src))?.[locale])
      )
        throw new Error("Retain the question drawing's exact language edition");
    }
  }
  const date = input.authoredOn;
  if (
    !/^\d{4}-\d{2}-\d{2}$/u.test(date) ||
    date > new Date().toISOString().slice(0, 10)
  )
    throw new Error("Invalid authorship date");
  if (!date || unit.changedOn > date)
    throw new Error("Lesson predates the source");
  let lessons = 0;
  const covered = new Set<string>();
  for (const [
    key,
    jaTitle,
    jaBody,
    enTitle,
    enBody,
    ...rest
  ] of input.materials) {
    const src = deps.get(key!);
    if (
      !src ||
      src.changedOn > date ||
      ![
        "diagram",
        "example",
        "explanation",
        "answerExplanation",
        "unit",
        "concept",
        "course",
      ].includes(src.kind) ||
      src.locale !== "ko" ||
      covered.has(key!) ||
      rest.length
    )
      throw new Error("Check exact lesson source " + key);
    covered.add(key!);
    for (const [locale, title, body] of [
      ["ja", jaTitle, jaBody],
      ["en", enTitle, enBody],
    ] as const) {
      if (
        src.kind === "diagram" &&
        records.some(
          (r) =>
            r.kind === "translation" &&
            r.locale === locale &&
            r.links.some(
              (link) =>
                link.role === "original" &&
                identity(link.target) === identity(src),
            ),
        )
      )
        continue;
      const exists = exactTranslation.get(src.id, src.revision, locale);
      if (exists) {
        if (title || body)
          throw new Error("Do not replace an existing translation " + src.id);
        const prior = JSON.parse(String(exists.body)) as ContentRecord;
        if (
          ["WITHDRAWN", "ARCHIVED", "DEPRECATED"].includes(prior.state) ||
          translationProblems(prior, src, (k) => deps.get(identity(k))).length
        )
          throw new Error("Unusable prior translation");
        depend(prior);
        continue;
      }
      if (
        !title?.trim() ||
        !body?.trim() ||
        ![
          "diagram",
          "example",
          "explanation",
          "answerExplanation",
          "unit",
          "concept",
          "course",
        ].includes(src.kind)
      )
        throw new Error("Missing material " + src.id + "/" + locale);
      const suffix = hash(identity(src)).slice(0, 20) + "-" + locale;
      const target = { id: src.id, revision: src.revision };
      const t: ContentRecord = {
        id: "translation:tri-lesson-" + suffix,
        revision: 1,
        kind: "translation",
        locale,
        title,
        scope: src.scope,
        purpose: "learning",
        origin: "authored",
        author: actor,
        state: "DRAFT",
        risk: src.risk,
        createdOn: date,
        changedOn: date,
        change: "initial",
        reason: "Private lesson translation; independent review pending",
        impact: "none",
        relearn: false,
        disciplines: src.disciplines,
        links: [{ role: "original", target }],
        data: {
          translatedTitle: title,
          body,
          ...(src.kind === "diagram"
            ? { questionDrawing: drawings.get(key!)?.[locale] }
            : {}),
          format: src.data.format === "markdown" ? "markdown" : "text",
          terminology: [title],
        },
      };
      const issues = translationProblems(t, src, (k) => deps.get(identity(k)));
      if (issues.length)
        throw new Error(src.id + "/" + locale + JSON.stringify(issues));
      records.push(t);
      lessons++;
      const sourceId = "source:tri-lesson-" + suffix;
      const exact = { id: t.id, revision: t.revision };
      sources.push({
        id: sourceId,
        target: exact,
        type: "original",
        title,
        author: actor,
        publisher: "Project Everyone",
        locator: "urn:project-everyone:" + t.id,
        publishedOn: date,
        accessedOn: date,
      });
      rights.push({
        id: "rights:tri-lesson-" + suffix,
        target: exact,
        sourceId,
        licenseId: "license:dev21-original-pending",
        holder: "Project Everyone",
        attribution: "Original translation; rights review pending",
        verified: false,
        education: false,
        modify: false,
        redistribute: false,
      });
    }
  }
  for (const key of drawings.keys())
    if (!covered.has(key))
      throw new Error("Missing localized text for drawing " + key);
  for (const link of unit.links.filter((l) => l.role === "material")) {
    const source = deps.get(identity(link.target))!;
    if (
      ["example", "explanation"].includes(source.kind) &&
      !covered.has(identity(source))
    )
      throw new Error("Untranslated material " + source.id);
    for (const l of source.links.filter((l) => l.role === "solution"))
      if (!covered.has(identity(l.target)))
        throw new Error("Untranslated example feedback");
  }
  for (const r of records) {
    if (r.author !== actor || r.state !== "DRAFT" || latest.get(r.id))
      throw new Error("Only new private draft revisions are accepted " + r.id);
  }
  if (
    rights.some(
      (row) => row.verified || row.education || row.modify || row.redistribute,
    )
  )
    throw new Error("Rights pending only");
  closeReferences();
  for (const r of packet) deps.delete(identity(r));
  const seed = validateRegistry(
    { ...header, records: [...deps.values()] },
    unit.id,
  );
  const command = change.parse({
    action: "batch",
    reason: "Focused trilingual unit draft registration",
    records,
    sources,
    rights,
    dryRun: process.argv[3] !== "register",
  });
  if (command.action !== "batch")
    throw new Error("Only private batch registration is supported");
  const request = hash(JSON.stringify(command));
  const folder = resolve(root, "editorial");
  mkdirSync(folder, { recursive: true });
  if (realpathSync(folder) !== folder)
    throw new Error("Unsafe authoring folder");
  // Isolate each exact source snapshot: a changed seed must not silently reuse an older registry.
  const location = resolve(
    folder,
    unit.id.slice(5) +
      "-r" +
      unit.revision +
      "-" +
      hash(JSON.stringify(seed)).slice(0, 16),
  );
  if (existsSync(location) && realpathSync(location) !== location)
    throw new Error("Unexpected editorial path");
  if (
    process.argv[3] === "register" &&
    !existsSync(resolve(location, "editorial.sqlite"))
  )
    throw new Error("Check this exact snapshot before registration");
  const workspace = await editorialWorkspace(location, seed, {
    channel: "public",
    authority: () => false,
  });
  try {
    if (!command.dryRun) {
      const dry = { ...command, dryRun: true };
      await workspace.perform(
        { role: "writer", actor },
        hash(JSON.stringify(dry)),
        dry,
        Date.now(),
      );
    }
    const result = await workspace.perform(
      { role: "writer", actor },
      request,
      command,
      Date.now(),
    );
    console.log(
      JSON.stringify(
        {
          workspace: location,
          unit: input.unit,
          originals,
          completions,
          existing: originalItems.length,
          lessons,
          dependencies: deps.size,
          request,
          result,
        },
        null,
        2,
      ),
    );
  } finally {
    workspace.close();
  }
} finally {
  stage.close();
  db.close();
}
