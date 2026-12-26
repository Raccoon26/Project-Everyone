import { foundationLookup } from "./tri-language-foundations.ts";
import {
  checkOrderFeedback,
  checkOrderGrading,
  localizedOrderAnswer,
} from "./tri-language-order.ts";
import {
  matchingFocus,
  localizedSteps,
  completionFeedback,
} from "./tri-language-focus.ts";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  statSync,
  lstatSync,
  realpathSync,
  existsSync,
} from "node:fs";
import { resolve, relative } from "node:path";
import {
  identity,
  type ContentKey,
  type ContentRecord,
  type Registry,
} from "../packages/content-schema/src/model.ts";
import { publication } from "../packages/content-schema/src/publication.ts";
import {
  ContentError,
  validateRegistry,
} from "../packages/content-schema/src/validation.ts";
import {
  questionTranslationMode,
  translationProblems,
} from "../packages/content-schema/src/translation.ts";
import {
  compare,
  type ModelAnswer,
  validateModel,
} from "../packages/assessment-engine/src/grading/evaluators.ts";
import type { Prompt } from "../packages/assessment-engine/src/contracts.ts";
import type { GradingRule } from "../packages/content-schema/src/grading.ts";
import { fingerprint } from "../packages/content-schema/src/canonical.ts";
import { buildBank } from "../packages/assessment-engine/src/bank.ts";
import { gradingProjection } from "../packages/assessment-engine/src/grading/projection.ts";
import { normalizeLabel } from "../packages/content-schema/src/questions.ts";

const languages = ["ko", "ja", "en"] as const;
type Language = (typeof languages)[number];
type Version = {
  title: string;
  prompt: string;
  options?: string[];
  answer: string;
  hint: string;
  keyIdea: string;
  explanation: string;
};
type Draft = {
  slug: string;
  unit: ContentKey;
  type: "choice" | "numeric" | "multiple" | "proof" | "boolean" | "symbolic";
  correct: string;
  distinction: string;
  difficulty: "introductory" | "standard" | "advanced";
  targetLocale?: string;
  versions: Record<Language, Version>;
};
const root = resolve(".content-store", "tri-language");
const original = resolve(
  ".content-store",
  "dev20-authoring",
  "editorial.sqlite",
);
const date = new Date().toISOString().slice(0, 10);
const authorship = "tri-language-author";
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const exactKey = ({ id, revision }: ContentKey) => ({ id, revision });
const parseKey = (value: string): ContentKey => {
  const [id, revision] = value.split("@");
  if (!id || !revision || !Number.isSafeInteger(Number(revision)))
    throw new Error("Invalid revision key " + value);
  return { id, revision: Number(revision) };
};
const shape = (value: string) =>
  digest(
    normalizeLabel(value)
      .replaceAll(/\d+(?:[.,]\d+)*/gu, "#")
      .replaceAll(/[^\p{L}\p{N}#]/gu, ""),
  );
function batches(path: string): Draft[] {
  const lines = readFileSync(path, "utf8")
    .replace(/^\uFEFF/u, "")
    .trim()
    .split(/\r?\n/u);
  if (lines.length % 4 !== 0 || lines.length > 80 * 4)
    throw new Error(
      "Use batches of at most 80 independently authored questions",
    );
  const results: Draft[] = [];
  for (let i = 0; i < lines.length; i += 4) {
    const [
      slug,
      unit,
      type,
      correct,
      distinction,
      targetLocale,
      difficulty = "standard",
      ...extra
    ] = lines[i]!.split("|");
    if (
      !slug ||
      !unit ||
      !correct ||
      !distinction ||
      extra.length ||
      (difficulty !== "introductory" &&
        difficulty !== "standard" &&
        difficulty !== "advanced") ||
      !(
        type === "choice" ||
        type === "numeric" ||
        type === "multiple" ||
        type === "proof" ||
        type === "boolean" ||
        type === "symbolic"
      )
    )
      throw new Error("Invalid draft header " + lines[i]);
    const versions = {} as Record<Language, Version>;
    for (let n = 0; n < languages.length; n++) {
      const locale = languages[n]!;
      const [tag, title, prompt, ...rest] = lines[i + n + 1]!.split("|");
      const options =
        type === "choice" || type === "multiple"
          ? rest.splice(0, 4)
          : type === "boolean"
            ? rest.splice(0, 2)
            : undefined;
      if (!options && rest.shift() !== "-")
        throw new Error("Use '-' for non-choice options");
      const [answer, hint, keyIdea, explanation] = rest;
      if (
        tag !== locale ||
        !title ||
        !prompt ||
        !answer ||
        !hint ||
        !keyIdea ||
        !explanation ||
        rest.length !== 4 ||
        options?.some((v) => !v)
      )
        throw new Error(
          "Invalid localized authoring row " + slug + "/" + locale,
        );
      versions[locale] = {
        title,
        prompt,
        options,
        answer,
        hint,
        keyIdea,
        explanation: localizedSteps(explanation).join("\n"),
      };
    }
    const stepCount = versions.ko.explanation.split("\n").length;
    if (
      languages.some((locale) => {
        const parts = versions[locale].explanation.split("\n");
        return parts.length !== stepCount || parts.some((step) => !step.trim());
      })
    )
      throw new Error("Mismatched localized solution steps " + slug);
    results.push({
      slug,
      unit: parseKey("unit:" + unit),
      type,
      correct,
      distinction,
      difficulty,
      ...(targetLocale ? { targetLocale } : {}),
      versions,
    });
  }
  return results;
}

function checkPrivate(registry: Registry, records: ContentRecord[]) {
  if (records.some((record) => record.state !== "DRAFT"))
    throw new Error("Only private drafts are supported");
  try {
    publication(registry, {
      id: "tri-draft-check",
      asOf: date,
      channel: "public",
      members: records.map(exactKey),
    });
  } catch (error) {
    if (
      error instanceof ContentError &&
      error.issues.length === records.length &&
      error.issues.every((issue) => issue.code === "NOT_PUBLISHABLE")
    )
      return;
    throw error;
  }
  throw new Error("Private drafts were not rejected by publication");
}

function run() {
  const store = resolve(".content-store");
  if (realpathSync(store) !== store)
    throw new Error("Use a real project content store");
  mkdirSync(root, { recursive: true });
  if (
    realpathSync(root) !== root ||
    realpathSync(original) !== original ||
    lstatSync(original).nlink !== 1
  )
    throw new Error("Use real local authoring and editorial paths");
  const stagePath = resolve(root, "questions.sqlite");
  if (
    existsSync(stagePath) &&
    (realpathSync(stagePath) !== stagePath ||
      lstatSync(stagePath).nlink !== 1 ||
      !lstatSync(stagePath).isFile())
  )
    throw new Error("Use a real private staging database");
  const db = new DatabaseSync(original, { readOnly: true });
  const stage = new DatabaseSync(stagePath);
  try {
    stage.exec(`
      PRAGMA journal_mode=DELETE;
      PRAGMA synchronous=FULL;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS bundles (
        id TEXT PRIMARY KEY, revision INTEGER NOT NULL, batch TEXT NOT NULL,
        discipline TEXT NOT NULL, level INTEGER NOT NULL, type TEXT NOT NULL,
        origin TEXT NOT NULL CHECK(origin IN ('new','completion')), source_digest TEXT NOT NULL,
        evidence TEXT NOT NULL, records TEXT NOT NULL, bytes INTEGER NOT NULL,
        state TEXT NOT NULL CHECK(state='DRAFT')
      );
      CREATE TABLE IF NOT EXISTS versions (
        id TEXT NOT NULL REFERENCES bundles(id), locale TEXT NOT NULL,
        fingerprint TEXT NOT NULL, prompt_shape TEXT NOT NULL,
        PRIMARY KEY(id,locale), UNIQUE(locale,prompt_shape)
      );
      CREATE INDEX IF NOT EXISTS bundle_facet ON bundles(discipline,level,type,id);
      CREATE TABLE IF NOT EXISTS baseline_shapes (
        locale TEXT NOT NULL, prompt_shape TEXT NOT NULL, id TEXT NOT NULL,
        PRIMARY KEY(locale,prompt_shape,id)
      );
      CREATE TABLE IF NOT EXISTS inventory (
        id TEXT NOT NULL, revision INTEGER NOT NULL, discipline TEXT NOT NULL,
        level INTEGER NOT NULL, type TEXT NOT NULL, locale TEXT NOT NULL,
        written INTEGER NOT NULL, complete INTEGER NOT NULL,
        PRIMARY KEY(id,revision,locale)
      );
      CREATE TABLE IF NOT EXISTS metadata (name TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS exclusions (id TEXT PRIMARY KEY REFERENCES bundles(id), reason TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS unit_questions (unit_id TEXT NOT NULL, question_id TEXT NOT NULL, category TEXT NOT NULL CHECK(category IN ('registered','staged')), PRIMARY KEY(unit_id,question_id,category));
      CREATE TABLE IF NOT EXISTS verified_drafts (id TEXT PRIMARY KEY REFERENCES bundles(id) ON DELETE CASCADE, digest TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS draft_history (id TEXT NOT NULL, source_digest TEXT NOT NULL, snapshot TEXT NOT NULL, PRIMARY KEY(id,source_digest));
    `);
    const linkUnit = stage.prepare(
      "INSERT OR IGNORE INTO unit_questions VALUES (?,?,?)",
    );
    const row = foundationLookup(db);
    const latest = db.prepare(
      "SELECT body FROM records WHERE id=? ORDER BY revision DESC LIMIT 1",
    );
    const find = (key: ContentKey): ContentRecord => {
      const result = row.get(key.id, key.revision);
      if (!result) throw new Error("Missing revision " + identity(key));
      return JSON.parse(String(result.body)) as ContentRecord;
    };
    const controls = db.prepare(
      "SELECT json_extract(body, ?) AS value FROM controls WHERE slot=1",
    );
    const control = (name: string) =>
      JSON.parse(String(controls.get("$." + name)?.value ?? "null"));
    const baseHeader = {
      schemaVersion: 2 as const,
      locales: control("locales"),
      countries: control("countries"),
      subdivisions: control("subdivisions"),
      licenses: control("licenses"),
    };
    const licenseId = baseHeader.licenses.find(
      (license: { id: string; status: string }) =>
        license.id === "license:dev21-original-pending" &&
        license.status === "pending",
    )?.id;
    if (!licenseId) throw new Error("Pending original license missing");

    function closure(initial: ContentRecord[]) {
      const found = new Map(initial.map((entry) => [identity(entry), entry]));
      const pending = [...initial];
      for (let i = 0; i < pending.length; i++) {
        const entry = pending[i]!;
        const refs = [
          ...entry.links.map((link) => link.target),
          ...(entry.previous ? [entry.previous] : []),
        ];
        for (const discipline of entry.disciplines) {
          const result = latest.get(discipline);
          if (!result) throw new Error("Missing discipline " + discipline);
          refs.push(exactKey(JSON.parse(String(result.body)) as ContentRecord));
        }
        for (const ref of refs) {
          if (found.has(identity(ref))) continue;
          const dependency = find(ref);
          found.set(identity(ref), dependency);
          pending.push(dependency);
          if (found.size > 1024)
            throw new Error(
              "Exact dependency closure exceeds the bounded validation window",
            );
        }
      }
      return found;
    }

    const insertShape = stage.prepare(
      "INSERT OR IGNORE INTO baseline_shapes VALUES (?,?,?)",
    );
    const insertInventory = stage.prepare(
      "INSERT INTO inventory VALUES (?,?,?,?,?,?,?,?)",
    );
    // Build a local translation lookup by streaming source records. It lives in SQLite, not a JS registry.
    stage.exec(
      "CREATE TABLE IF NOT EXISTS baseline_translations (id TEXT NOT NULL, revision INTEGER NOT NULL, locale TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(id,revision,locale))",
    );
    const variants = stage.prepare(
      "SELECT body FROM baseline_translations WHERE id=? AND revision=? AND locale=?",
    );
    const existingVariants = stage.prepare(
      "INSERT INTO baseline_translations VALUES (?,?,?,?) ON CONFLICT(id,revision,locale) DO UPDATE SET body=excluded.body",
    );
    if (process.argv[2] === "inventory") {
      const started = performance.now();
      stage.exec("BEGIN IMMEDIATE");
      try {
        stage.exec(
          "DELETE FROM baseline_shapes; DELETE FROM baseline_translations; DELETE FROM inventory; DELETE FROM unit_questions WHERE category='registered'",
        );
        for (const value of db
          .prepare(
            "SELECT body FROM records r WHERE kind='translation' AND state NOT IN ('WITHDRAWN','ARCHIVED','DEPRECATED') AND NOT EXISTS (SELECT 1 FROM records s WHERE s.id=r.id AND s.revision>r.revision) ORDER BY revision",
          )
          .iterate()) {
          const entry = JSON.parse(String(value.body)) as ContentRecord;
          const ref = entry.links.find(
            (link) => link.role === "original",
          )?.target;
          if (ref && languages.includes(entry.locale as Language))
            existingVariants.run(
              ref.id,
              ref.revision,
              entry.locale,
              String(value.body),
            );
        }
        for (const value of db
          .prepare(
            "SELECT body FROM records r WHERE kind='question' AND json_extract(body,'$.origin')='authored' AND NOT EXISTS (SELECT 1 FROM records s WHERE s.id=r.id AND s.revision>r.revision) AND state NOT IN ('WITHDRAWN','ARCHIVED','DEPRECATED') ORDER BY id",
          )
          .iterate()) {
          const entry = JSON.parse(String(value.body)) as ContentRecord;
          for (const link of entry.links.filter((link) => link.role === "unit"))
            linkUnit.run(link.target.id, entry.id, "registered");
          const related = entry.links
            .filter((link) =>
              [
                "answer",
                "solution",
                "hint",
                "alternativeSolution",
                "misconception",
                "grading",
                "media",
                "stimulus",
              ].includes(link.role),
            )
            .map((link) => find(link.target));
          for (const item of related.filter(
            (item) => item.kind === "gradingContract",
          ))
            for (const link of item.links.filter(
              (item) => item.role === "rubric",
            ))
              related.push(find(link.target));
          const practice = entry.data.practice as {
            level: number;
            choices?: unknown[];
            fields?: unknown[];
            categories?: unknown[];
          };
          const model =
            related.some((item) => item.kind === "answer") &&
            related.some((item) => item.kind === "answerExplanation") &&
            related.some((item) => item.kind === "gradingContract");
          for (const locale of languages) {
            const getVariant = (e: ContentRecord) => {
              const result = variants.get(e.id, e.revision, locale);
              return result
                ? (JSON.parse(String(result.body)) as ContentRecord)
                : undefined;
            };
            const variant = locale === entry.locale ? entry : getVariant(entry);
            if (variant)
              insertShape.run(
                locale,
                shape(String(variant.data.prompt ?? variant.data.body)),
                entry.id,
              );
            const complete = Boolean(
              variant &&
              model &&
              (locale === entry.locale ||
                ([
                  "questionChoices",
                  "questionFields",
                  "questionCategories",
                ].every(
                  (field, index) =>
                    ![practice.choices, practice.fields, practice.categories][
                      index
                    ] || Boolean(variant.data[field]),
                ) &&
                  related.every(
                    (item) =>
                      item.kind === "gradingContract" ||
                      (Boolean(getVariant(item)) &&
                        (item.kind !== "answerExplanation" ||
                          item.data.feedback === undefined ||
                          Boolean(getVariant(item)?.data.feedback)) &&
                        (item.kind !== "rubric" ||
                          Boolean(getVariant(item)?.data.rubricLabels))),
                  ))),
            );
            insertInventory.run(
              entry.id,
              entry.revision,
              entry.disciplines[0]!,
              practice.level,
              String(entry.data.type),
              locale,
              Number(Boolean(variant)),
              Number(complete),
            );
          }
        }
        stage
          .prepare(
            "INSERT OR REPLACE INTO metadata VALUES ('baseline_inventory','ready')",
          )
          .run();
        stage.exec("COMMIT");
      } catch (error) {
        stage.exec("ROLLBACK");
        throw error;
      }
      console.log(
        JSON.stringify(
          {
            ms: performance.now() - started,
            memory: process.memoryUsage(),
            inventory: stage
              .prepare(
                "SELECT locale,COUNT(*) total,SUM(written) written,SUM(complete) complete FROM inventory GROUP BY locale",
              )
              .all(),
            allThree: stage
              .prepare(
                "SELECT count(*) n FROM (SELECT id FROM inventory GROUP BY id HAVING sum(complete)=3)",
              )
              .get(),
          },
          null,
          2,
        ),
      );
      return;
    }

    if (process.argv[2] === "exclude") {
      const id = process.argv[3];
      const reason = process.argv[4];
      if (!id || !reason)
        throw new Error(
          "Provide exact staged ID and substantive exclusion reason",
        );
      stage.prepare("INSERT INTO exclusions VALUES (?,?)").run(id, reason);
      console.log("Excluded from counts; original payload retained: " + id);
      return;
    }
    function exactTranslation(source: ContentRecord, locale: Language) {
      const indexed = variants.get(source.id, source.revision, locale);
      if (!indexed) return undefined;
      const cached = JSON.parse(String(indexed.body)) as ContentRecord;
      const actual = find(exactKey(cached));
      const current = latest.get(actual.id);
      if (
        !current ||
        String(current.body) !== String(indexed.body) ||
        actual.locale !== locale ||
        actual.kind !== "translation" ||
        !actual.links.some(
          (l) =>
            l.role === "original" && identity(l.target) === identity(source),
        ) ||
        ["WITHDRAWN", "ARCHIVED", "DEPRECATED"].includes(actual.state)
      )
        throw new Error(
          "Recheck the exact editorial variant " + identity(actual),
        );
      return actual;
    }
    if (process.argv[2] === "verify") {
      const started = performance.now();
      let validated = 0,
        projected = 0,
        gated = 0,
        maxClosure = 0;
      const evidence = stage.prepare(
        "INSERT OR REPLACE INTO verified_drafts VALUES (?,?)",
      );
      stage.exec("BEGIN IMMEDIATE");
      try {
        for (const row of stage
          .prepare(
            "SELECT id,revision,records,bytes,origin FROM bundles WHERE NOT EXISTS(SELECT 1 FROM exclusions WHERE exclusions.id=bundles.id) ORDER BY id",
          )
          .iterate()) {
          const payload = String(row.records);
          if (Buffer.byteLength(payload) !== row.bytes)
            throw new Error("Payload size mismatch " + row.id);
          const batch = JSON.parse(payload) as Pick<
            Registry,
            "records" | "sources" | "rights"
          >;
          const q =
            batch.records.find((entry) => entry.id === row.id) ??
            find({ id: String(row.id), revision: Number(row.revision) });
          if (row.origin === "new")
            for (const link of q.links.filter((link) => link.role === "unit"))
              linkUnit.run(link.target.id, q.id, "staged");
          const retained = (
            (batch as { retained?: ContentKey[] }).retained ?? []
          ).map((key) => find(key));
          for (const entry of retained) {
            const source = entry.links.find((link) => link.role === "original");
            if (
              !source ||
              !languages.includes(entry.locale as Language) ||
              identity(
                exactTranslation(
                  find(source.target),
                  entry.locale as Language,
                )!,
              ) !== identity(entry)
            )
              throw new Error("Exact language reference changed");
          }
          const deps = closure([q, ...batch.records, ...retained]);
          const registry = validateRegistry(
            {
              ...baseHeader,
              records: [...deps.values()],
              sources: batch.sources,
              rights: batch.rights,
            },
            String(row.id),
          );
          checkPrivate(registry, batch.records);
          maxClosure = Math.max(maxClosure, deps.size);
          const privateRecords = registry.records.map((record) => ({
            ...record,
            fingerprint: fingerprint(record),
            sources: [],
          }));
          const selected = buildBank(privateRecords, date).fixed.find(
            (item) => identity(item.row.key) === identity(q),
          );
          if (!selected) {
            if (q.risk !== "high")
              throw new Error(
                "Missing ordinary question bank projection " + q.id,
              );
            gated++;
          } else {
            if (
              q.links.some(
                (l) => l.role === "media" && find(l.target).kind === "diagram",
              ) &&
              selected.prompts.some(
                (p) =>
                  p.locale !== q.locale &&
                  !selected.localizedDrawings?.[p.locale],
              )
            )
              throw new Error("Missing translated drawing " + q.id);
            if (selected.prompts.length !== 3)
              throw new Error(
                "Incomplete localized question bank projection " + q.id,
              );
            const result = gradingProjection(
              privateRecords,
              [selected],
              date,
            )[0];
            if (!result || (result.feedbackVariants?.length ?? 0) !== 2)
              throw new Error("Incomplete localized feedback " + q.id);
            if (q.data.type === "order") {
              const { model, policies } = result.bundle;
              for (const prompt of selected.prompts) {
                const explanation = prompt.translation
                  ? result.feedbackVariants?.find(
                      (item) => item.locale === prompt.locale,
                    )
                  : result.feedback;
                if (!explanation)
                  throw new Error("Missing ordered feedback " + q.id);
                checkOrderFeedback(prompt, explanation, model, privateRecords);
                checkOrderGrading(prompt, model, policies[0]!.policy);
              }
            }
            if (
              q.links.some((link) => link.role === "hint") &&
              result.hints.some((hint) => hint.variants?.length !== 2)
            )
              throw new Error("Incomplete localized hints " + q.id);
            projected++;
          }
          evidence.run(String(row.id), digest(payload));
          validated++;
        }
        stage.exec("COMMIT");
      } catch (error) {
        stage.exec("ROLLBACK");
        throw error;
      }
      console.log(
        JSON.stringify(
          {
            validated,
            projected,
            gated,
            maxClosure,
            ms: performance.now() - started,
            memory: process.memoryUsage(),
          },
          null,
          2,
        ),
      );
      return;
    }
    if (process.argv[2] === "export") {
      const id = process.argv[3];
      const row = stage
        .prepare(
          "SELECT records FROM bundles WHERE id=? AND NOT EXISTS(SELECT 1 FROM exclusions WHERE exclusions.id=bundles.id)",
        )
        .get(id ?? "");
      if (!row)
        throw new Error("Select an exact active staged question or completion");
      console.log(String(row.records));
      return;
    }
    if (process.argv[2] === "plan") {
      const focus = JSON.parse(
        readFileSync(resolve("docs/content/production-plan.json"), "utf8"),
      ).activeProduction as {
        discipline: string;
        unit: string;
        strategy: string;
      };
      if (
        focus.strategy !== "subject-depth-first" ||
        !focus.unit ||
        !focus.discipline
      )
        throw new Error(
          "Set the exact active subject and unit before planning",
        );
      const countBy = (facet: "discipline" | "level") =>
        new Map(
          stage
            .prepare(
              `SELECT ${facet} AS key,SUM(n) AS n FROM (SELECT ${facet},COUNT(*) n FROM inventory WHERE locale='ko' GROUP BY ${facet} UNION ALL SELECT ${facet},COUNT(*) n FROM bundles WHERE origin='new' AND NOT EXISTS(SELECT 1 FROM exclusions WHERE exclusions.id=bundles.id) GROUP BY ${facet}) GROUP BY ${facet}`,
            )
            .all()
            .map((row) => [String(row.key), Number(row.n)]),
        );
      const disciplines = countBy("discipline"),
        levels = countBy("level");
      const unitCount = stage.prepare(
        "SELECT COUNT(*) n FROM unit_questions WHERE unit_id=? AND (category='registered' OR NOT EXISTS(SELECT 1 FROM exclusions WHERE exclusions.id=question_id))",
      );
      type Candidate = {
        unit: string;
        discipline: string;
        level: number;
        scope: ContentRecord["scope"];
        prerequisites: string[];
        disciplineCount: number;
        levelCount: number;
        unitCount: number;
      };
      const unit = find(parseKey(focus.unit));
      const newest = row.get(unit.id);
      if (
        !newest ||
        identity(JSON.parse(String(newest.body))) !== focus.unit ||
        !matchingFocus(focus, unit) ||
        unit.origin !== "authored" ||
        ["WITHDRAWN", "DEPRECATED", "ARCHIVED"].includes(unit.state) ||
        !Number.isInteger(unit.data.level)
      )
        throw new Error(
          "Active unit unavailable or superseded; preserve checkpoint",
        );
      const discipline = focus.discipline,
        level = Number(unit.data.level);
      const prerequisite = unit.links.filter(
        (link) => link.role === "prerequisite",
      );
      if (
        prerequisite.some((link) =>
          ["WITHDRAWN", "DEPRECATED", "ARCHIVED"].includes(
            find(link.target).state,
          ),
        )
      )
        throw new Error("Unavailable prerequisite");
      const candidate: Candidate = {
        unit: identity(unit),
        discipline,
        level,
        scope: unit.scope,
        prerequisites: prerequisite.map((link) => identity(link.target)),
        disciplineCount: disciplines.get(discipline) ?? 0,
        levelCount: levels.get(String(level)) ?? 0,
        unitCount: Number(unitCount.get(unit.id)?.n ?? 0),
      };
      console.log(JSON.stringify([candidate], null, 2));
      return;
    }
    if (process.argv[2] === "stats") {
      console.log(
        JSON.stringify(
          {
            baseline: stage
              .prepare(
                "SELECT locale,COUNT(*) total,SUM(written) written,SUM(complete) complete FROM inventory GROUP BY locale",
              )
              .all(),
            baselineFacets: stage
              .prepare(
                "SELECT discipline,level,type,COUNT(*) count FROM inventory WHERE locale='ko' GROUP BY discipline,level,type",
              )
              .all(),
            baselineAllThree: stage
              .prepare(
                "SELECT count(*) n FROM (SELECT id FROM inventory GROUP BY id HAVING sum(complete)=3)",
              )
              .get(),
            staged: stage
              .prepare(
                "SELECT origin,COUNT(*) count,SUM(bytes) bytes FROM bundles WHERE NOT EXISTS(SELECT 1 FROM exclusions WHERE exclusions.id=bundles.id) GROUP BY origin",
              )
              .all(),
            facets: stage
              .prepare(
                "SELECT discipline,level,type,COUNT(*) count FROM bundles WHERE origin='new' AND NOT EXISTS(SELECT 1 FROM exclusions WHERE exclusions.id=bundles.id) GROUP BY discipline,level,type",
              )
              .all(),
            versions: stage
              .prepare(
                "SELECT locale,COUNT(*) count FROM versions WHERE NOT EXISTS(SELECT 1 FROM exclusions WHERE exclusions.id=versions.id) GROUP BY locale",
              )
              .all(),
            completionNewLanguages: stage
              .prepare(
                "SELECT v.locale,COUNT(*) count FROM versions v JOIN bundles b ON b.id=v.id JOIN inventory i ON i.id=b.id AND i.revision=b.revision AND i.locale=v.locale WHERE b.origin='completion' AND i.written=0 AND NOT EXISTS(SELECT 1 FROM exclusions WHERE exclusions.id=b.id) GROUP BY v.locale",
              )
              .all(),
            completionStructuralGains: stage
              .prepare(
                "SELECT i.locale,COUNT(*) count FROM inventory i JOIN bundles b ON b.id=i.id AND b.revision=i.revision WHERE b.origin='completion' AND i.complete=0 AND NOT EXISTS(SELECT 1 FROM exclusions e WHERE e.id=b.id) GROUP BY i.locale",
              )
              .all(),
            exclusions: stage.prepare("SELECT id,reason FROM exclusions").all(),
            archivedDraftCorrections: stage
              .prepare("SELECT COUNT(*) n FROM draft_history")
              .get(),
            integrity: stage.prepare("PRAGMA integrity_check").all(),
            size: statSync(resolve(root, "questions.sqlite")).size,
          },
          null,
          2,
        ),
      );
      return;
    }

    const path = resolve(process.argv[3] ?? "");
    if (
      !["stage", "stage-revise", "complete", "complete-revise"].includes(
        process.argv[2] ?? "",
      ) ||
      !relative(root, path).startsWith(
        "authoring" + (process.platform === "win32" ? "\\" : "/"),
      )
    )
      throw new Error(
        "Use inventory, stats, or stage <private authoring file>",
      );
    if (
      !stage
        .prepare("SELECT value FROM metadata WHERE name='baseline_inventory'")
        .get()
    )
      throw new Error("Run inventory first");
    const started = performance.now();
    if (
      realpathSync(path) !== path ||
      !lstatSync(path).isFile() ||
      lstatSync(path).nlink !== 1 ||
      statSync(path).size > 4 * 1024 * 1024
    )
      throw new Error("Use a bounded and regular private authoring file");
    const drafts = ["stage", "stage-revise"].includes(process.argv[2] ?? "")
      ? batches(path)
      : [];
    let added = 0;
    let reused = 0;
    let maxClosure = 0;
    let maxHeap = 0;
    const batch = relative(root, path).replaceAll("\\", "/");
    function reuseOrArchiveDraft(
      id: string,
      sourceDigest: string,
      origin: "completion" | "new",
      revise: boolean,
    ) {
      const previous = stage
        .prepare("SELECT * FROM bundles WHERE id=?")
        .get(id);
      if (!previous) return false;
      if (previous.source_digest === sourceDigest) return true;
      if (
        !revise ||
        previous.origin !== origin ||
        stage.prepare("SELECT id FROM exclusions WHERE id=?").get(id)
      )
        throw new Error(
          "Do not replace an existing draft without an explicit authoring correction: " +
            id,
        );
      const priorVersions = stage
        .prepare("SELECT * FROM versions WHERE id=? ORDER BY locale")
        .all(id);
      stage
        .prepare("INSERT INTO draft_history VALUES (?,?,?)")
        .run(
          id,
          String(previous.source_digest),
          JSON.stringify({ bundle: previous, versions: priorVersions }),
        );
      stage.prepare("DELETE FROM versions WHERE id=?").run(id);
      stage
        .prepare(
          "DELETE FROM unit_questions WHERE question_id=? AND category='staged'",
        )
        .run(id);
      stage.prepare("DELETE FROM bundles WHERE id=?").run(id);
      return false;
    }
    stage.exec("BEGIN IMMEDIATE");
    try {
      if (
        process.argv[2] === "complete" ||
        process.argv[2] === "complete-revise"
      ) {
        const lines = readFileSync(path, "utf8")
          .replace(/^\uFEFF/u, "")
          .trim()
          .split(/\r?\n/u);
        if (lines.length % 3 !== 0 || lines.length > 80 * 3)
          throw new Error("Split completion authoring into bounded batches");
        for (let i = 0; i < lines.length; i += 3) {
          const q = find(parseKey("question:" + lines[i]));
          const sourceDigest = digest(
            JSON.stringify([q, ...lines.slice(i, i + 3)]),
          );
          if (
            reuseOrArchiveDraft(
              q.id,
              sourceDigest,
              "completion",
              process.argv[2] === "complete-revise",
            )
          ) {
            reused++;
            continue;
          }
          const refs = q.links
            .filter((link) =>
              [
                "answer",
                "solution",
                "grading",
                "hint",
                "media",
                "stimulus",
                "alternativeSolution",
                "misconception",
              ].includes(link.role),
            )
            .map((link) => find(link.target));
          const answer = refs.find((item) => item.kind === "answer");
          const feedback = refs.find(
            (item) => item.kind === "answerExplanation",
          );
          const grading = refs.find((item) => item.kind === "gradingContract");
          const practice = q.data.practice as {
            level: number;
            choices?: { id: string; text: string }[];
          };
          const diagram = refs.find(
            (r) => r.kind === "diagram" && r.data.drawing && !r.data.timeline,
          );
          if (
            diagram &&
            !q.links.some(
              (l) =>
                l.role === "media" && identity(l.target) === identity(diagram),
            )
          )
            throw new Error("Drawing must be linked directly to prompt");
          const rubricLink = grading?.links.find((l) => l.role === "rubric");
          const rubric = rubricLink ? find(rubricLink.target) : undefined;
          const isManual = q.data.type === "proof";
          const isMulti = q.data.type === "multiple";
          const isOrder = q.data.type === "order";
          const selectable = q.data.type === "choice" || isMulti || isOrder;
          if (
            !languages.includes(q.locale as Language) ||
            !["choice", "numeric", "proof", "multiple", "order"].includes(
              String(q.data.type),
            ) ||
            refs.length !== (diagram ? 4 : 3) ||
            !answer ||
            !feedback ||
            !grading ||
            Boolean(rubric) !== isManual ||
            (rubric && rubric.kind !== "rubric") ||
            (selectable && practice.choices?.length !== 4)
          )
            throw new Error(
              "Use four choices, exact multiple selections, four ordered steps, numeric or a manual proof with its linked rubric; additional assets and hints need exact authored fields",
            );
          const policy = grading.data.policy as {
            rule: GradingRule;
            maximum: number;
          };
          if (
            (isMulti &&
              (policy.rule.kind !== "multiple" ||
                policy.rule.method !== "exact")) ||
            (isManual && policy.rule.kind !== "manual")
          )
            throw new Error("Unsupported scoring policy " + q.id);
          const criteria = (rubric?.data.criteria ?? []) as {
            label: string;
            description?: string;
          }[];
          const sourceFeedback = feedback.data.feedback as {
            answer: string;
            review?: string;
            steps: string[];
            misconceptions: { code: string; text: string }[];
          };
          if (
            !sourceFeedback.steps.length ||
            isManual !== Boolean(sourceFeedback.review) ||
            (isManual &&
              (!criteria.length || criteria.some((c) => !c.description))) ||
            sourceFeedback.misconceptions.length !== 1
          )
            throw new Error(
              "Completion format requires matching structured feedback",
            );
          const records: ContentRecord[] = [];
          const retained: ContentRecord[] = [];
          const chosen = (answer.data.choices ?? []) as string[];
          const orderedModel = isOrder
            ? (answer.data as ModelAnswer)
            : undefined;
          if (orderedModel) {
            if (sourceFeedback.answer !== orderedModel.response)
              throw new Error(
                "Source order answer and explanation disagree " + q.id,
              );
            checkOrderGrading(
              {
                key: exactKey(q),
                locale: q.locale,
                type: "order",
                title: q.title,
                prompt: String(q.data.prompt),
                choices: practice.choices,
              },
              orderedModel,
              policy,
            );
          }
          const checkedVersions = [
            {
              locale: q.locale,
              prompt: String(q.data.prompt),
              fingerprint: digest(
                JSON.stringify([q, answer, feedback, grading]),
              ),
            },
          ];
          const lookup = (key: ContentKey) => find(key);
          const missingLanguages = languages.filter(
            (locale) => locale !== q.locale,
          );
          for (let n = 1; n <= 2; n++) {
            const locale = missingLanguages[n - 1]!;
            const [tag, rawTitle, rawPrompt, ...fields] =
              lines[i + n]!.split("|");
            let title = rawTitle,
              prompt = rawPrompt;
            let review: string | undefined;
            let rubricLabels:
              { label: string; description: string }[] | undefined;
            const reuse = rawTitle === "@preserve";
            const questionDrawing = diagram
              ? JSON.parse(fields.pop() ?? "")
              : undefined;
            if (reuse) {
              const questionVariant = exactTranslation(q, locale),
                solutionVariant = exactTranslation(feedback, locale);
              if (
                !questionVariant ||
                !solutionVariant ||
                !rawPrompt ||
                !fields[0] ||
                fields.length !== (rubric ? 3 : 2) ||
                identity(questionVariant) !== rawPrompt ||
                identity(solutionVariant) !== fields[0]
              )
                throw new Error(
                  "Specify both exact retained translation revisions " + q.id,
                );
              const translated = solutionVariant.data
                .feedback as typeof sourceFeedback & {
                keyIdea: string;
              };
              const options = questionVariant.data.questionChoices as
                { id: string; text: string }[] | undefined;
              if (
                !translated ||
                translated.answer !== fields[1] ||
                !translated.steps.length ||
                translated.misconceptions.length !== 1 ||
                translated.misconceptions[0]!.code !==
                  sourceFeedback.misconceptions[0]!.code ||
                (practice.choices &&
                  (!options ||
                    practice.choices.some(
                      (choice, index) => options[index]?.id !== choice.id,
                    )))
              )
                throw new Error("Incompatible prior localized model " + q.id);
              for (const [source, target] of [
                [q, questionVariant],
                [feedback, solutionVariant],
              ] as const)
                if (translationProblems(target, source, lookup).length)
                  throw new Error(
                    "Prior translation needs separate review " +
                      identity(target),
                  );
              if (rubric) {
                const previous = exactTranslation(rubric, locale);
                if (
                  !previous ||
                  identity(previous) !== fields[2] ||
                  !translated.review ||
                  translationProblems(previous, rubric, lookup).length ||
                  !previous.data.rubricLabels
                )
                  throw new Error(
                    "Missing exact retained rubric or self-check text",
                  );
                retained.push(previous);
              }
              title = questionVariant.title;
              prompt = String(questionVariant.data.body);
              fields.splice(
                0,
                fields.length,
                ...(options?.map((opt) => opt.text) ?? ["-"]),
                translated.answer,
                translated.keyIdea,
                ...translated.steps,
                translated.misconceptions[0]!.text,
              );
              retained.push(questionVariant, solutionVariant);
            }
            if (rubric && !reuse) {
              const tail = fields.splice(-(1 + 2 * criteria.length));
              review = tail.shift();
              rubricLabels = criteria.map(() => ({
                label: tail.shift()!,
                description: tail.shift()!,
              }));
              if (
                !review?.trim() ||
                rubricLabels.some(
                  (c) => !c.label?.trim() || !c.description?.trim(),
                )
              )
                throw new Error("Missing localized rubric");
            }
            const choices = selectable ? fields.splice(0, 4) : undefined;
            if (!choices && fields.shift() !== "-")
              throw new Error("Use '-' for numeric completions");
            const {
              answerText: suppliedAnswer,
              keyIdea,
              steps,
              misconception,
            } = completionFeedback(fields, sourceFeedback.steps.length);
            if (
              tag !== locale ||
              ![
                title,
                prompt,
                ...(choices ?? []),
                suppliedAnswer,
                keyIdea,
                ...steps,
                misconception,
              ].every(Boolean)
            )
              throw new Error(
                "Missing completion fields " + q.id + "/" + locale,
              );
            const questionChoices = choices?.map((text, index) => ({
              id: practice.choices![index]!.id,
              text: text!,
            }));
            const answerText =
              isOrder && !reuse
                ? localizedOrderAnswer(questionChoices!, chosen, suppliedAnswer)
                : suppliedAnswer;
            if (
              questionChoices &&
              !isOrder &&
              !isMulti &&
              (chosen.length !== 1 ||
                questionChoices.find((choice) => choice.id === chosen[0])
                  ?.text !== answerText)
            )
              throw new Error(
                "Translated choice and answer disagree " + q.id + "/" + locale,
              );
            if (
              isMulti &&
              (!questionChoices ||
                !chosen.length ||
                chosen.some(
                  (key) =>
                    !questionChoices.some(
                      (c) => c.id === key && answerText!.includes(c.text),
                    ),
                ))
            )
              throw new Error(
                "Multiple answer needs every exact localized option",
              );
            const completionSources: ContentRecord[] = [
              q,
              answer,
              feedback,
              ...(rubric ? [rubric] : []),
              ...(diagram ? [diagram] : []),
            ];
            for (const source of completionSources) {
              if (reuse && source !== answer && source !== diagram) continue;
              if (variants.get(source.id, source.revision, locale))
                throw new Error(
                  "Preserve existing translation of " +
                    source.id +
                    "/" +
                    locale,
                );
              const data =
                source === q
                  ? {
                      body: prompt,
                      ...(questionChoices ? { questionChoices } : {}),
                      questionTranslation: questionTranslationMode(q, lookup),
                    }
                  : source === diagram
                    ? { body: questionDrawing.description, questionDrawing }
                    : source === rubric
                      ? { body: steps.join("\n"), rubricLabels }
                      : source === answer
                        ? { body: answerText }
                        : {
                            body: steps.join("\n"),
                            feedback: {
                              answer: answerText,
                              ...(review ? { review } : {}),
                              keyIdea,
                              steps,
                              misconceptions: [
                                {
                                  code: sourceFeedback.misconceptions[0]!.code,
                                  text: misconception,
                                },
                              ],
                            },
                          };
              const translation: ContentRecord = {
                id:
                  "translation:tri-existing-" +
                  digest(source.id).slice(0, 24) +
                  "-" +
                  locale,
                revision: 1,
                kind: "translation",
                title: title!,
                locale,
                scope: source.scope,
                purpose: "learning",
                origin: "authored",
                author: authorship,
                state: "DRAFT",
                risk: source.risk,
                createdOn: date,
                changedOn: date,
                change: "initial",
                reason:
                  "Exact registered revision language completion; independent review pending",
                impact: "none",
                relearn: false,
                disciplines: source.disciplines,
                ...(source.targetLocale
                  ? { targetLocale: source.targetLocale }
                  : {}),
                links: [{ role: "original", target: exactKey(source) }],
                data: {
                  translatedTitle: title!,
                  format: "text",
                  terminology: [title!],
                  ...data,
                },
              };
              const issues = translationProblems(translation, source, lookup);
              if (issues.length)
                throw new Error(
                  q.id + "/" + locale + " " + JSON.stringify(issues),
                );
              records.push(translation);
            }
            const localized: Prompt = {
              key: exactKey(q),
              type: q.data.type as
                "choice" | "multiple" | "numeric" | "proof" | "order",
              locale,
              title: title!,
              prompt: prompt!,
              choices: questionChoices,
            };
            const model = orderedModel ?? {
              response: String(answer.data.response),
              ...(questionChoices ? { choices: chosen } : {}),
            };
            if (!isOrder) validateModel(localized, model, policy.rule);
            if (isOrder) {
              checkOrderGrading(localized, model, policy);
            } else if (isManual) {
              for (const value of ["", answerText!]) {
                const mark = compare(
                  localized,
                  { kind: "text", value },
                  model,
                  policy.rule,
                  policy.maximum,
                  [],
                );
                if (
                  !("state" in mark) ||
                  mark.state !== "MANUAL_REVIEW_REQUIRED"
                )
                  throw new Error("Do not auto-score a proof");
              }
            } else if (questionChoices && isMulti) {
              const order = questionChoices.map((opt) => opt.id);
              for (let mask = 1; mask < 1 << order.length; mask++) {
                const ids = order.filter((_, index) =>
                  Boolean(mask & (1 << index)),
                );
                const mark = compare(
                  localized,
                  { kind: "choice", ids },
                  model,
                  policy.rule,
                  policy.maximum,
                  order,
                );
                const expected =
                  ids.length === chosen.length &&
                  ids.every((x) => chosen.includes(x));
                if (
                  !("earned" in mark) ||
                  mark.earned !== (expected ? policy.maximum : 0)
                )
                  throw new Error("Incorrect exact-set grading " + q.id);
              }
            } else if (questionChoices)
              for (const opt of questionChoices) {
                const result = compare(
                  localized,
                  { kind: "choice", ids: [opt.id] },
                  model,
                  policy.rule,
                  policy.maximum,
                  questionChoices.map((choice) => choice.id),
                );
                if (
                  !("earned" in result) ||
                  result.earned !==
                    (chosen.includes(opt.id) ? policy.maximum : 0)
                )
                  throw new Error(
                    "Localized existing grading mismatch " + q.id,
                  );
              }
            else {
              for (const [value, expected] of [
                [answerText!, policy.maximum],
                [String(Number(model.response) + 1), 0],
              ] as const) {
                const result = compare(
                  localized,
                  { kind: "text", value },
                  model,
                  policy.rule,
                  policy.maximum,
                  [],
                );
                if (!("earned" in result) || result.earned !== expected)
                  throw new Error(
                    "Localized existing numeric answer mismatch " + q.id,
                  );
              }
            }
            checkedVersions.push({
              locale,
              prompt: prompt!,
              fingerprint: digest(lines[i + n]!),
            });
          }
          const deps = closure([...records, q, ...retained]);
          maxClosure = Math.max(maxClosure, deps.size);
          const sources: Registry["sources"] = records.map((entry, index) => ({
            id:
              "source:tri-existing-" + digest(q.id).slice(0, 24) + "-" + index,
            target: exactKey(entry),
            type: "original",
            title: entry.title,
            author: authorship,
            publisher: "Project Everyone",
            locator: "urn:project-everyone:" + entry.id,
            publishedOn: date,
            accessedOn: date,
          }));
          const rights: Registry["rights"] = records.map((entry, index) => ({
            id:
              "rights:tri-existing-" + digest(q.id).slice(0, 24) + "-" + index,
            target: exactKey(entry),
            sourceId: sources[index]!.id,
            licenseId,
            holder: "Project Everyone",
            attribution: "Original translation; revision-level rights pending",
            verified: false,
            education: false,
            modify: false,
            redistribute: false,
          }));
          const checked = validateRegistry(
            { ...baseHeader, records: [...deps.values()], sources, rights },
            q.id,
          );
          checkPrivate(checked, records);
          const payload = JSON.stringify({
            records,
            sources,
            rights,
            ...(retained.length ? { retained: retained.map(exactKey) } : {}),
          });
          stage
            .prepare("INSERT INTO bundles VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
            .run(
              q.id,
              q.revision,
              batch,
              q.disciplines[0]!,
              practice.level,
              String(q.data.type),
              "completion",
              sourceDigest,
              "Preserved exact localized dependencies; missing authored translations and matching structured feedback, including explicit manual rubrics where supplied",
              payload,
              Buffer.byteLength(payload),
              "DRAFT",
            );
          const addVersion = stage.prepare(
            "INSERT INTO versions VALUES (?,?,?,?)",
          );
          for (const version of checkedVersions)
            addVersion.run(
              q.id,
              version.locale,
              version.fingerprint,
              shape(version.prompt),
            );
          added++;
          maxHeap = Math.max(maxHeap, process.memoryUsage().heapUsed);
        }
      }
      for (const draft of drafts) {
        const id = "question:tri-" + draft.slug;
        // Preserve pre-focus digests when the original standard difficulty is implicit.
        const sourceDigest = digest(
          JSON.stringify(draft, (key, value) =>
            key === "difficulty" && value === "standard" ? undefined : value,
          ),
        );
        if (
          reuseOrArchiveDraft(
            id,
            sourceDigest,
            "new",
            process.argv[2] === "stage-revise",
          )
        ) {
          reused++;
          continue;
        }
        if (latest.get(id))
          throw new Error("Original ID already registered " + id);
        const unit = find(draft.unit);
        if (unit.kind !== "unit" || unit.disciplines.length !== 1)
          throw new Error("Select one exact unit");
        if (unit.id.startsWith("unit:foundation-")) {
          const active = JSON.parse(
            readFileSync("docs/content/production-plan.json", "utf8"),
          ).activeProduction;
          if (!matchingFocus(active, unit))
            throw new Error("Use the selected private unit");
        }
        const level = Number(unit.data.level);
        const base = {
          revision: 1,
          purpose: "learning",
          origin: "authored",
          state: "DRAFT",
          risk: unit.risk,
          createdOn: date,
          changedOn: date,
          change: "initial",
          reason:
            "Three-language original question production; independent review pending",
          impact: "none",
          relearn: false,
          disciplines: unit.disciplines,
          scope: unit.scope,
          author: authorship,
        } as const;
        const make = (
          kind: ContentRecord["kind"],
          keyPrefix: string,
          locale: Language,
          title: string,
          data: ContentRecord["data"],
          links: ContentRecord["links"] = [],
        ): ContentRecord => ({
          ...base,
          kind,
          id: keyPrefix + ":tri-" + draft.slug,
          locale,
          title,
          data,
          links,
        });
        const target = (role: string, record: ContentKey) => ({
          role,
          target: exactKey(record),
        });
        const optionIds =
          draft.type === "boolean" ? ["true", "false"] : ["a", "b", "c", "d"];
        const choices = (v: Version) =>
          v.options?.map((text, index) => ({ id: optionIds[index]!, text }));
        const source = draft.versions.ko;
        const solution = (v: Version) => ({
          answer: v.answer,
          keyIdea: v.keyIdea,
          steps: v.explanation.split("\n"),
        });
        const answer = make("answer", "answer", "ko", source.title, {
          response:
            draft.type === "numeric" || draft.type === "symbolic"
              ? draft.correct
              : source.answer,
          ...(source.options ? { choices: draft.correct.split(",") } : {}),
        });
        const feedback = make(
          "answerExplanation",
          "answer-explanation",
          "ko",
          source.title,
          {
            body: source.explanation,
            format: "text",
            feedback: solution(source),
          },
        );
        answer.links.push(target("explanation", feedback));
        const hint = make("hint", "hint", "ko", source.title, {
          clue: source.hint,
          order: 1,
          beforeSubmit: true,
        });
        const rule: GradingRule =
          draft.type === "numeric"
            ? { kind: "numeric", decimal: "dot" }
            : draft.type === "multiple"
              ? { kind: "multiple", method: "exact", penalty: 0 }
              : draft.type === "proof"
                ? { kind: "manual" }
                : draft.type === "symbolic"
                  ? { kind: "symbolic", variable: "x", form: "polynomial" }
                  : { kind: "choice" };
        const rubric =
          draft.type === "proof"
            ? make("rubric", "rubric", "ko", source.title, {
                criteria: [
                  {
                    label: source.keyIdea,
                    description: source.explanation,
                    weight: 1,
                  },
                ],
              })
            : undefined;
        const grading = make(
          "gradingContract",
          "grading-contract",
          "ko",
          source.title,
          {
            engine:
              draft.type === "numeric"
                ? "numeric-tolerance"
                : draft.type === "proof"
                  ? "manual"
                  : draft.type === "symbolic"
                    ? "symbolic"
                    : "exact",
            policy: {
              version: 1,
              maximum: 1,
              reveal: "study",
              effectiveOn: date,
              rule,
            },
          },
          rubric ? [target("rubric", rubric)] : [],
        );
        const languageSensitive = unit.disciplines[0] === "discipline:10";
        const question = make(
          "question",
          "question",
          "ko",
          source.title,
          {
            prompt: source.prompt,
            format: "text",
            type: draft.type,
            practice: {
              level,
              difficulty: draft.difficulty,
              mode: "practice",
              ...(source.options ? { choices: choices(source) } : {}),
            },
          },
          [
            target("answer", answer),
            target("solution", feedback),
            target("hint", hint),
            target("grading", grading),
            target("unit", unit),
            ...unit.links.filter((link) =>
              ["concept", "objective", "prerequisite"].includes(link.role),
            ),
          ],
        );
        if (languageSensitive) {
          const targetLocale =
            draft.targetLocale ??
            (unit.id === "unit:english-classroom-requests" ? "en" : undefined);
          if (!targetLocale)
            throw new Error(
              "Specify the language being assessed independently of the explanation locale",
            );
          question.targetLocale = targetLocale;
        }
        const course = row.get(unit.id.replace("unit:", "course:"));
        if (course)
          question.links.push(
            target("course", JSON.parse(String(course.body)) as ContentRecord),
          );
        const records = [
          question,
          answer,
          feedback,
          hint,
          grading,
          ...(rubric ? [rubric] : []),
        ];
        const originals = new Map(
          records.map((record) => [identity(record), record]),
        );
        for (const locale of ["ja", "en"] as const) {
          const version = draft.versions[locale];
          const translate = (
            record: ContentRecord,
            body: string,
            extra: ContentRecord["data"] = {},
          ) => {
            const translation = make(
              "translation",
              "translation",
              locale,
              version.title,
              {
                translatedTitle: version.title,
                body,
                format: "text",
                terminology: [version.title],
                ...extra,
              },
              [target("original", record)],
            );
            translation.id += "-" + locale + "-" + record.kind.toLowerCase();
            if (record.targetLocale)
              translation.targetLocale = record.targetLocale;
            const issues = translationProblems(translation, record, (key) =>
              originals.get(identity(key)),
            );
            if (issues.length)
              throw new Error(
                id +
                  "/" +
                  locale +
                  "/" +
                  record.kind +
                  " " +
                  JSON.stringify(issues),
              );
            records.push(translation);
          };
          translate(question, version.prompt, {
            questionTranslation: languageSensitive
              ? "instruction-only"
              : "equivalent",
            ...(version.options ? { questionChoices: choices(version) } : {}),
          });
          translate(answer, version.answer);
          translate(feedback, version.explanation, {
            feedback: solution(version),
          });
          translate(hint, version.hint);
          if (rubric)
            translate(rubric, version.explanation, {
              rubricLabels: [
                { label: version.keyIdea, description: version.explanation },
              ],
            });
        }
        for (const locale of languages) {
          const v = draft.versions[locale];
          const prompt: Prompt = {
            key: exactKey(question),
            type: draft.type,
            locale,
            title: v.title,
            prompt: v.prompt,
            choices: choices(v),
          };
          const model = {
            response: String(answer.data.response),
            choices: answer.data.choices as string[] | undefined,
          };
          validateModel(prompt, model, rule);
          const order = choices(v)?.map((item) => item.id) ?? [];
          if (rule.kind === "choice" || rule.kind === "multiple") {
            for (let mask = 1; mask < 1 << order.length; mask++) {
              const ids = order.filter((_, i) => Boolean(mask & (1 << i)));
              if (rule.kind === "choice" && ids.length !== 1) continue;
              const mark = compare(
                prompt,
                { kind: "choice", ids },
                model,
                rule,
                1,
                order,
              );
              const expected =
                ids.length === model.choices!.length &&
                ids.every((value) => model.choices!.includes(value));
              if (!("earned" in mark) || mark.earned !== Number(expected))
                throw new Error("Unexpected grading result " + id);
            }
          } else if (rule.kind === "numeric" || rule.kind === "symbolic") {
            for (const [value, expected] of [
              [draft.correct, 1],
              [
                rule.kind === "symbolic"
                  ? draft.correct + "+1"
                  : String(Number(draft.correct) + 1),
                0,
              ],
            ] as const) {
              const mark = compare(
                prompt,
                { kind: "text", value },
                model,
                rule,
                1,
                [],
              );
              if (!("earned" in mark) || mark.earned !== expected)
                throw new Error("Numeric grading mismatch " + id);
            }
          } else {
            const mark = compare(
              prompt,
              { kind: "text", value: v.answer },
              model,
              rule,
              1,
              [],
            );
            if (!("state" in mark) || mark.state !== "MANUAL_REVIEW_REQUIRED")
              throw new Error("Manual response was automatically scored");
          }
          const fingerprint = shape(v.prompt);
          if (
            stage
              .prepare(
                "SELECT id FROM baseline_shapes WHERE locale=? AND prompt_shape=?",
              )
              .get(locale, fingerprint) ||
            stage
              .prepare(
                "SELECT id FROM versions WHERE locale=? AND prompt_shape=?",
              )
              .get(locale, fingerprint)
          )
            throw new Error(
              "Potential duplicate or numeric variant " + id + "/" + locale,
            );
        }
        const deps = closure(records);
        maxClosure = Math.max(maxClosure, deps.size);
        const sources: Registry["sources"] = records.map((entry, index) => ({
          id: "source:tri-" + draft.slug + "-" + index,
          target: exactKey(entry),
          type: "original",
          title: entry.title,
          author: authorship,
          publisher: "Project Everyone",
          locator: "urn:project-everyone:" + entry.id,
          publishedOn: date,
          accessedOn: date,
        }));
        const rights: Registry["rights"] = records.map((entry, index) => ({
          id: "rights:tri-" + draft.slug + "-" + index,
          target: exactKey(entry),
          sourceId: sources[index]!.id,
          licenseId,
          holder: "Project Everyone",
          attribution: "Original authoring; revision-level rights pending",
          verified: false,
          education: false,
          modify: false,
          redistribute: false,
        }));
        const checked = validateRegistry(
          { ...baseHeader, records: [...deps.values()], sources, rights },
          id,
        );
        checkPrivate(checked, records);
        const payload = JSON.stringify({ records, sources, rights });
        stage
          .prepare("INSERT INTO bundles VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
          .run(
            id,
            1,
            batch,
            unit.disciplines[0]!,
            level,
            draft.type,
            "new",
            sourceDigest,
            draft.distinction,
            payload,
            Buffer.byteLength(payload),
            "DRAFT",
          );
        const insert = stage.prepare("INSERT INTO versions VALUES (?,?,?,?)");
        for (const locale of languages)
          insert.run(
            id,
            locale,
            digest(JSON.stringify(draft.versions[locale])),
            shape(draft.versions[locale].prompt),
          );
        added++;
        maxHeap = Math.max(maxHeap, process.memoryUsage().heapUsed);
      }
      stage.exec("COMMIT");
    } catch (error) {
      stage.exec("ROLLBACK");
      throw error;
    }
    console.log(
      JSON.stringify(
        {
          batch,
          added,
          reused,
          maxClosure,
          maxHeap,
          ms: performance.now() - started,
          dbBytes: statSync(resolve(root, "questions.sqlite")).size,
          memory: process.memoryUsage(),
        },
        null,
        2,
      ),
    );
  } finally {
    stage.close();
    db.close();
  }
}
run();
