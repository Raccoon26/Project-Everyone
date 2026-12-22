import { join } from "node:path";
import { lstat } from "node:fs/promises";
import {
  canonical,
  fingerprint,
  sha256,
} from "../../packages/content-schema/src/canonical.ts";
import {
  identity,
  lifecycle,
  recordSchema,
  type ContentKey,
  type ContentRecord,
  type Registry,
} from "../../packages/content-schema/src/model.ts";
import { verifyRegistration } from "../../packages/content-schema/src/change.ts";
import {
  publication,
  type PublicationAuthority,
} from "../../packages/content-schema/src/publication.ts";
import {
  ContentError,
  contentIssue,
  validateRegistry,
  isWithdrawn,
} from "../../packages/content-schema/src/validation.ts";
import {
  activateRelease,
  checkedDirectory,
  deactivateRevision,
  inspectActiveSnapshot,
  inspectStagedSnapshot,
  recordWithdrawals,
  stageRelease,
} from "../../packages/content-schema/src/snapshot.ts";
import { validateQuestionRegistration } from "../../tools/question-registration.ts";
import { checkMediaFile } from "../../tools/media-files.ts";
import {
  actionRoles,
  batchLimit,
  reviewRoles,
  type Change,
  type Grant,
  type ListQuery,
} from "../../packages/content-schema/src/editorial.ts";
import { editorialDatabase } from "./database.ts";
import { editorialStatistics } from "./statistics.ts";
import {
  originalOf,
  translationReviewState,
} from "../../packages/content-schema/src/translation.ts";

export class EditorialError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, status = 409) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

type Options = (
  | { channel: "test" }
  | { channel: "public"; authority: PublicationAuthority; mediaRoot?: string }
) & { maxBatch?: number };
const permitted = (row: Pick<ContentRecord, "kind" | "data">) =>
  !(
    row.kind === "question" &&
    (row.data.practice as { mode?: unknown } | undefined)?.mode === "restricted"
  ) &&
  !(
    row.kind === "gradingContract" &&
    (row.data.policy as { reveal?: unknown } | undefined)?.reveal ===
      "protected"
  );
export function publicEligibility(registry: Registry) {
  const exact = new Map(registry.records.map((row) => [identity(row), row]));
  const blocked = new Set<string>();
  const queue = registry.records.filter((row) => !permitted(row));
  const privateKinds = new Set([
    "answer",
    "answerExplanation",
    "gradingContract",
    "hint",
    "questionStimulus",
    "questionGenerator",
  ]);
  for (const owner of queue) {
    if (blocked.has(identity(owner))) continue;
    blocked.add(identity(owner));
    for (const { target } of owner.links) {
      const child = exact.get(identity(target));
      if (child && privateKinds.has(child.kind)) queue.push(child);
    }
  }
  return (row: ContentKey) => !blocked.has(identity(row));
}
const deny = () => {
  throw new EditorialError("FORBIDDEN", 403);
};
const equalKey = (a: ContentKey, b: ContentKey) => identity(a) === identity(b);
function hasAnswerExplanation(
  row: ContentRecord,
  find: (key: ContentKey) => ContentRecord | undefined,
) {
  const answer = row.links.find((link) => link.role === "answer")?.target;
  return Boolean(
    answer &&
    (row.links.some((link) => link.role === "solution") ||
      find(answer)?.links.some((link) => link.role === "explanation")),
  );
}

export async function editorialWorkspace(
  directory: string,
  seed: Registry,
  options: Options,
) {
  const root = await checkedDirectory(directory, true);
  const releaseRoot = await checkedDirectory(join(root, "publication"), true);
  const databasePath = join(root, "editorial.sqlite");
  const files = await Promise.all(
    ["", "-wal", "-shm", "-journal"].map((suffix) =>
      lstat(databasePath + suffix).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      }),
    ),
  );
  for (const file of files) {
    if (file && (!file.isFile() || file.nlink !== 1))
      throw new EditorialError("PRIVATE_STORE_PATH");
  }
  // This directory is private and exclusively managed by the single local process.
  const db = editorialDatabase(databasePath, validateRegistry(seed));
  const origin = options.channel === "test" ? "test" : "authored";
  const authority =
    options.channel === "public" ? options.authority : undefined;
  let chain: Promise<unknown> = Promise.resolve();
  function serialized<T>(operation: () => Promise<T>): Promise<T> {
    const result = chain.then(operation);
    chain = result.catch(() => undefined);
    return result;
  }
  function event(command: Change, time: string) {
    return {
      action: command.action,
      at: time,
      reason: `sha256:${sha256(command.reason)}`,
      target: "target" in command ? identity(command.target) : undefined,
      release: "release" in command ? command.release : undefined,
      count: "records" in command ? command.records.length : undefined,
    };
  }
  function detail(grant: Grant, key: ContentKey) {
    const row = db.read(key);
    if (!row) throw new EditorialError("REVISION_UNAVAILABLE", 404);
    const reviews = db
      .targetControls("reviews", key)
      .map(({ actor, ...review }) => ({
        ...review,
        own: actor === grant.actor,
      }));
    const approvals = db
      .targetControls("approvals", key)
      .map(({ actor, ...approval }) => ({
        ...approval,
        own: actor === grant.actor,
      }));
    const source = row.kind === "translation" ? originalOf(row) : undefined;
    const original = source && db.read(source);
    const latest = source && db.history(source.id, Number.MAX_SAFE_INTEGER)[0];
    const current =
      source && latest && db.read({ id: source.id, revision: latest.revision });
    return {
      record: row,
      fingerprint: fingerprint(row),
      reviews,
      approvals,
      sources: db.targetControls("sources", key),
      rights: db.targetControls("rights", key),
      history: db.history(row.id, Number.MAX_SAFE_INTEGER),
      ...(source
        ? {
            translation: {
              original: source,
              sourceLocale: original?.locale,
              sourceCurrentRevision: current?.revision,
              state: translationReviewState(
                row,
                original,
                current,
                db.withdrawn(row) || db.withdrawn(source),
              ),
            },
          }
        : {}),
    };
  }
  function allow(grant: Grant, command: Change) {
    if (!actionRoles[command.action].includes(grant.role)) deny();
    if (
      command.action === "review" &&
      !reviewRoles[grant.role]?.includes(command.type)
    )
      deny();
    if (
      authority &&
      command.action === "review" &&
      !authority(grant.actor, command.type === "expert" ? "expert" : "reviewer")
    )
      deny();
    if (
      authority &&
      grant.role === "publisher" &&
      !authority(grant.actor, "publisher")
    )
      deny();
  }

  async function batch(
    grant: Grant,
    command: Extract<Change, { action: "batch" }>,
    day: string,
  ) {
    if (command.records.length > (options.maxBatch ?? batchLimit))
      throw new EditorialError("BATCH_TOO_LARGE", 413);
    const before = db.registry();
    const exact = new Map(before.records.map((row) => [identity(row), row]));
    const changed: ContentRecord[] = [];
    const owned = new Set<string>();
    const invalid = [];
    const origins = before.records.map(() => "existing registry");
    let unchanged = 0;
    const seen = new Set<string>();
    for (const [i, item] of command.records.entries()) {
      const path = `batch[${i + 1}]`;
      const parsed = recordSchema.safeParse({
        ...(item && typeof item === "object" ? item : {}),
        state: "DRAFT",
        author: grant.actor,
        origin,
      });
      if (!parsed.success) {
        invalid.push(
          ...parsed.error.issues.map((issue) =>
            contentIssue(
              "BATCH_RECORD",
              issue.path.join("."),
              issue.message,
              undefined,
              path,
            ),
          ),
        );
        continue;
      }
      const row = parsed.data,
        key = identity(row);
      if (seen.has(key)) {
        invalid.push(
          contentIssue(
            "DUPLICATE_REVISION",
            "revision",
            "Submit each key once per batch",
            row,
            path,
          ),
        );
        continue;
      }
      seen.add(key);
      if (!permitted(row) && row.purpose !== "learning") {
        invalid.push(
          contentIssue(
            "ACCESS_SCOPE",
            "purpose",
            "Use a learning record for restricted content",
            row,
            path,
          ),
        );
        continue;
      }
      const older = exact.get(key);
      if (older && fingerprint(older) === fingerprint(row)) {
        unchanged++;
        owned.add(key);
        continue;
      }
      if (older) {
        invalid.push(
          contentIssue(
            "REVISION_EXISTS",
            "revision",
            "Register a new revision for edits",
            row,
            path,
          ),
        );
        continue;
      }
      if (row.createdOn > day || row.changedOn > day) {
        invalid.push(
          contentIssue(
            "FUTURE_REVISION",
            "changedOn",
            "Use a current or historical date",
            row,
            path,
          ),
        );
        continue;
      }
      const prior = row.previous && exact.get(identity(row.previous));
      if (prior && prior.author !== grant.actor) {
        invalid.push(
          contentIssue(
            "REVISION_OWNER",
            "previous",
            "Only the assigned author can register a revision",
            row,
            path,
          ),
        );
        continue;
      }
      changed.push(row);
      exact.set(key, row);
      owned.add(key);
      origins.push(path);
    }
    if (invalid.length) throw new ContentError(invalid.slice(0, 100));
    function controls<T extends { id: string }>(
      existing: T[],
      proposed: T[],
      name: string,
    ) {
      const byId = new Map(existing.map((item) => [item.id, item]));
      const items = [...existing];
      for (const item of proposed) {
        const old = byId.get(item.id);
        if (old) {
          if (canonical(old) !== canonical(item))
            throw new ContentError([
              contentIssue(
                "CONTROL_EXISTS",
                name,
                "Choose a new ID for changed provenance",
              ),
            ]);
          continue;
        }
        byId.set(item.id, item);
        items.push(item);
      }
      return items;
    }
    for (const row of [...command.sources, ...command.rights]) {
      const key = identity(row.target);
      if (
        !owned.has(key) ||
        !["DRAFT", "CHANGES_REQUIRED"].includes(exact.get(key)!.state)
      )
        deny();
    }
    let next: Registry;
    try {
      next = validateRegistry(
        {
          ...before,
          records: [...before.records, ...changed],
          sources: controls(before.sources, command.sources, "sources"),
          rights: controls(
            before.rights,
            command.rights.map((row) => ({ ...row, verified: false })),
            "rights",
          ),
          licenses: controls(
            before.licenses,
            command.licenses.map((row) => ({
              ...row,
              status: "pending" as const,
            })),
            "licenses",
          ),
        },
        "batch",
        undefined,
        origins,
      );
    } catch (error) {
      if (error instanceof ContentError)
        throw new ContentError(error.issues.slice(0, 100));
      throw error;
    }
    for (const row of changed) {
      if (row.kind !== "question" || !row.data.practice) continue;
      if (!hasAnswerExplanation(row, (key) => exact.get(identity(key))))
        invalid.push(
          contentIssue(
            "ANSWER_EXPLANATION_REQUIRED",
            "links",
            "Include the exact answer and explanation revisions in this batch or the existing registry",
            row,
          ),
        );
    }
    if (invalid.length) throw new ContentError(invalid.slice(0, 100));
    const registration = verifyRegistration(before, next);
    const questions = await validateQuestionRegistration(next);
    return {
      next,
      changed,
      result: {
        added: changed.length,
        unchanged,
        dryRun: command.dryRun,
        duplicateCandidates: questions.duplicates.slice(0, 50),
        controls: registration.controls,
      },
    };
  }

  // Submitting an already validated draft changes only its state. No review,
  // approval, provenance, reference, or publication data is modified.
  function submit(
    grant: Grant,
    command: Extract<Change, { action: "submit" }>,
  ) {
    const row = db.read(command.target);
    if (!row || db.withdrawn(command.target))
      throw new EditorialError("REVISION_UNAVAILABLE", 404);
    if (fingerprint(row) !== command.fingerprint)
      throw new EditorialError("REVISION_CHANGED");
    if (row.author !== grant.actor) deny();
    if (row.state !== "DRAFT")
      throw new EditorialError("NEW_REVISION_REQUIRED");
    if (!lifecycle[row.state].includes("IN_REVIEW"))
      throw new EditorialError("STATE_TRANSITION");
    if (row.purpose === "listing")
      throw new ContentError([
        contentIssue(
          "LISTING_CONTRACT",
          "slug",
          "Use a stable normalized slug and a distinct draft-state listing for navigation only",
          row,
        ),
      ]);
    if (
      row.kind === "question" &&
      row.data.practice &&
      permitted(row) &&
      !hasAnswerExplanation(row, db.read)
    )
      throw new EditorialError("ANSWER_EXPLANATION_REQUIRED", 422);
    return { ...row, state: "IN_REVIEW" as const };
  }

  function revision(
    grant: Grant,
    command: Exclude<
      Extract<Change, { target: ContentKey }>,
      Extract<Change, { action: "submit" }>
    >,
    day: string,
    before: Registry,
  ) {
    const index = before.records.findIndex((row) =>
      equalKey(row, command.target),
    );
    const row = before.records[index];
    if (!row || isWithdrawn(before, row))
      throw new EditorialError("REVISION_UNAVAILABLE", 404);
    if (fingerprint(row) !== command.fingerprint)
      throw new EditorialError("REVISION_CHANGED");
    const own = row.author === grant.actor;
    const transition = (state: ContentRecord["state"]) => {
      if (!lifecycle[row.state].includes(state))
        throw new EditorialError("STATE_TRANSITION");
      before.records[index] = { ...row, state };
    };
    switch (command.action) {
      case "verify-rights": {
        if (own) deny();
        if (
          row.state !== "IN_REVIEW" ||
          before.reviews.some(
            (review) =>
              equalKey(review.target, row) && review.type === "rights",
          )
        )
          throw new EditorialError("RIGHTS_REVIEW_CLOSED");
        const grants = before.rights.filter(
          (item) =>
            equalKey(item.target, row) &&
            command.grants.includes(item.id) &&
            item.education &&
            item.redistribute,
        );
        if (grants.length !== new Set(command.grants).size)
          throw new EditorialError("RIGHTS_CONTRACT", 422);
        for (const license of before.licenses)
          if (grants.some((item) => item.licenseId === license.id))
            license.status = "verified";
        for (const item of grants) item.verified = true;
        break;
      }
      case "review": {
        if (own) deny();
        if (row.state !== "IN_REVIEW")
          throw new EditorialError("NOT_IN_REVIEW");
        if (
          command.type === "rights" &&
          command.outcome === "passed" &&
          !before.rights.some(
            (item) => equalKey(item.target, row) && item.verified,
          )
        )
          throw new EditorialError("RIGHTS_NOT_VERIFIED", 422);
        before.reviews.push({
          target: command.target,
          fingerprint: command.fingerprint,
          type: command.type,
          outcome: command.outcome,
          evidence: command.reason,
          on: day,
          actor: grant.actor,
          origin: row.origin,
          role: command.type === "expert" ? "expert" : "reviewer",
        });
        if (command.outcome === "changes-required")
          transition("CHANGES_REQUIRED");
        break;
      }
      case "approve": {
        if (
          own ||
          before.reviews.some(
            (review) =>
              equalKey(review.target, row) && review.actor === grant.actor,
          )
        )
          deny();
        transition("APPROVED");
        before.approvals.push({
          target: command.target,
          fingerprint: command.fingerprint,
          evidence: command.reason,
          on: day,
          expiresBefore: command.expiresBefore,
          actor: grant.actor,
          origin: row.origin,
          role: "publisher",
        });
        try {
          publication(
            before,
            {
              id: "approval-check",
              asOf: day,
              channel: options.channel,
              members: [command.target],
            },
            authority,
          );
        } catch (error) {
          if (!(error instanceof ContentError)) throw error;
          const relevant = error.issues.filter(
            (issue) => issue.code !== "PRIVATE_REFERENCE",
          );
          if (relevant.length) throw new ContentError(relevant);
        }
        break;
      }
      case "invalidate":
        transition("CHANGES_REQUIRED");
        before.approvals = before.approvals.filter(
          (item) => !equalKey(item.target, row),
        );
        break;
      case "retire":
        transition(command.state);
        break;
      case "withdraw":
        transition("WITHDRAWN");
        before.tombstones.push({
          ...command.target,
          on: day,
          reason: command.category,
        });
        if (command.replacement)
          before.replacements.push({
            from: command.target,
            to: command.replacement,
            on: day,
          });
        break;
    }
    const next = validateRegistry(before);
    return { next, row: next.records[index]! };
  }

  async function release(
    command: Extract<Change, { release: string }>,
    day: string,
  ) {
    const current = db.registry();
    const eligible = publicEligibility(current);
    if (command.action === "stage") {
      const candidate = await stageRelease(
        releaseRoot,
        current,
        {
          id: command.release,
          asOf: day,
          channel: options.channel,
          members: command.members,
        },
        {
          authorized: authority,
          readMedia:
            options.channel === "public" && options.mediaRoot
              ? async (row) =>
                  (await checkMediaFile(options.mediaRoot!, row)).bytes
              : undefined,
          allowRecord: eligible,
        },
      );
      return {
        release: candidate.manifest.releaseId,
        records: candidate.manifest.files.reduce(
          (n, file) => n + file.items,
          0,
        ),
        shards: candidate.manifest.files.length,
      };
    }
    const candidate = await inspectStagedSnapshot(
      releaseRoot,
      command.release,
      options.channel,
    );
    const members = [...candidate.contents.values()].map(
      ({ id, revision }) => ({ id, revision }),
    );
    const projection = publication(
      current,
      { id: command.release, asOf: day, channel: options.channel, members },
      authority,
    );
    for (const row of projection.records)
      if (
        !eligible(row) ||
        candidate.contents.get(identity(row))?.projection !==
          sha256(canonical(row))
      )
        throw new EditorialError("RELEASE_STALE");
    await activateRelease(
      releaseRoot,
      command.release,
      current,
      options.channel,
    );
    return { release: command.release, active: true, records: members.length };
  }

  function perform(grant: Grant, id: string, command: Change, clock: number) {
    return serialized(async () => {
      const now = new Date(clock).toISOString(),
        day = now.slice(0, 10);
      const description = event(command, now);
      const request = sha256(canonical(command));
      try {
        allow(grant, command);
        const prior = db.receipt(grant.actor, id);
        if (prior) {
          if (prior.digest !== request)
            throw new EditorialError("REQUEST_CONFLICT");
          return JSON.parse(prior.result) as unknown;
        }
        if (command.action === "batch") {
          const result = await batch(grant, command, day);
          db.transaction(() => {
            if (!command.dryRun) {
              for (const row of result.changed) db.write(row);
              db.updateControls(result.next);
            }
            db.audit(grant, {
              ...description,
              result: command.dryRun ? "validated" : "committed",
            });
            if (!command.dryRun)
              db.saveReceipt(grant.actor, id, request, result.result);
          });
          return result.result;
        }
        if ("release" in command) {
          db.audit(grant, { ...description, result: "started" });
          const result = await release(command, day);
          db.transaction(() => {
            db.audit(grant, { ...description, result: "completed" });
            db.saveReceipt(grant.actor, id, request, result);
          });
          return result;
        }
        const result =
          command.action === "submit"
            ? { row: submit(grant, command), next: undefined }
            : revision(grant, command, day, db.registry());
        if (command.action === "withdraw") {
          db.audit(grant, { ...description, result: "started" });
          await recordWithdrawals(
            releaseRoot,
            result.next!.tombstones,
            options.channel,
          );
        }
        if (command.action === "invalidate" || command.action === "retire")
          await deactivateRevision(
            releaseRoot,
            command.target,
            options.channel,
          );
        const outcome = {
          key: identity(result.row),
          state: result.row.state,
          fingerprint: fingerprint(result.row),
        };
        db.transaction(() => {
          db.write(result.row);
          if (result.next) db.updateControls(result.next);
          db.audit(grant, { ...description, result: "committed" });
          db.saveReceipt(grant.actor, id, request, outcome);
        });
        return outcome;
      } catch (error) {
        db.audit(grant, {
          ...description,
          result: "rejected",
          error:
            error instanceof EditorialError
              ? error.code
              : error instanceof ContentError
                ? "CONTENT_VALIDATION"
                : "OPERATION_FAILED",
        });
        throw error;
      }
    });
  }
  async function active(set?: Set<string>) {
    return inspectActiveSnapshot(
      releaseRoot,
      options.channel,
      (_file, rows) => {
        if (set) for (const row of rows) set.add(identity(row));
      },
    );
  }
  return {
    close: db.close,
    databasePath,
    releaseRoot,
    perform,
    detail,
    history: db.history,
    list: (query: ListQuery) => {
      const page = db.select(query);
      return {
        ...page,
        items: page.items.map((row) => ({
          id: row.id,
          revision: row.revision,
          title: row.title,
          kind: row.kind,
          locale: row.locale,
          state: row.state,
          scope: row.scope,
        })),
      };
    },
    active: () => serialized(() => active()),
    preview: (id: string) =>
      serialized(async () => {
        const snapshot = await inspectStagedSnapshot(
          releaseRoot,
          id,
          options.channel,
        );
        return snapshot.manifest;
      }),
    stats: (clock: number, query?: ListQuery) =>
      serialized(async () => {
        const ids = new Set<string>();
        await active(ids);
        return editorialStatistics(
          db.registry(),
          ids,
          new Date(clock).toISOString(),
          query,
        );
      }),
    audit: (grant: Grant, before: number) => {
      if (grant.role !== "operations") deny();
      return { integrity: db.verifyAudit(), entries: db.auditPage(before) };
    },
  };
}
