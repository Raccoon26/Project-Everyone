import { afterEach, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  change,
  listQuery,
  type Grant,
} from "../../packages/content-schema/src/editorial.ts";
import { editorialWorkspace } from "../../infrastructure/editorial/workspace.ts";
import { editorialEndpoint } from "../../infrastructure/editorial/api.ts";
import {
  addRevision,
  record,
  reviewed,
  target,
} from "../fixtures/content-engine.ts";
import { editorialSeed } from "../fixtures/editorial.ts";
import {
  canShowAd,
  type Layout,
} from "../../packages/design-system/src/layout.ts";

const writer: Grant = { actor: "editor-writer", role: "writer" };
const subject: Grant = { actor: "editor-subject", role: "subject" };
const rights: Grant = { actor: "editor-rights", role: "rights" };
const publisher: Grant = { actor: "editor-publisher", role: "publisher" };
const operations: Grant = { actor: "editor-operations", role: "operations" };
const date = Date.parse("2026-06-01T00:00:00Z");
// The integration suite flushes SQLite and atomically replaces real files.
vi.setConfig({ testTimeout: 30_000 });
type Workspace = Awaited<ReturnType<typeof editorialWorkspace>>;
const created: { workspace: Workspace; directory: string }[] = [];
async function setup(seed = editorialSeed()) {
  const parent = resolve(process.env.PE_ADMIN_STORE ?? ".content-store");
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, "unit-editorial-"));
  const workspace = await editorialWorkspace(directory, seed, {
    channel: "test",
  });
  created.push({ directory, workspace });
  return {
    workspace,
    seed,
    run: (
      grant: Grant,
      operation: object,
      id = crypto.randomUUID(),
      at = date,
    ) =>
      workspace.perform(
        grant,
        id,
        change.parse({ reason: "Synthetic review evidence", ...operation }),
        at,
      ),
  };
}

it("excludes a separately selected protected answer from the release", async () => {
  const answer = record("answer:protected-editorial", "answer", {
    response: "Synthetic protected answer",
  });
  const question = record(
    "question:protected-editorial",
    "question",
    {
      prompt: "Synthetic restricted question",
      type: "text",
      practice: { level: 4, difficulty: "standard", mode: "restricted" },
    },
    { links: [{ role: "answer", target: target(answer) }] },
  );
  const { workspace, run } = await setup(reviewed([answer, question]));
  await expect(
    run(publisher, {
      action: "stage",
      release: "protected-candidate",
      members: [target(answer)],
    }),
  ).rejects.toThrow("Release contains a restricted record");
  expect(await workspace.active()).toBeNull();
});
afterEach(async () => {
  for (const { workspace, directory } of created.splice(0)) {
    workspace.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it("validates, commits and replays an atomic batch, and preserves both exact revisions", async () => {
  const { workspace, run } = await setup();
  const item = record("concept:dev20-batch", "concept", {
    summary: "Synthetic batch data",
  });
  expect(
    await run(writer, { action: "batch", records: [item], dryRun: true }),
  ).toMatchObject({ added: 1, dryRun: true });
  expect(() => workspace.detail(writer, target(item))).toThrow(
    "REVISION_UNAVAILABLE",
  );
  const id = crypto.randomUUID(),
    batch = { action: "batch", records: [item] };
  const applied = await run(writer, batch, id);
  expect(applied).toMatchObject({ added: 1, unchanged: 0 });
  expect(await run(writer, batch, id)).toEqual(applied);
  expect(await run(writer, batch)).toMatchObject({ added: 0, unchanged: 1 });
  await expect(
    run(writer, { ...batch, reason: "Different payload" }, id),
  ).rejects.toThrow("REQUEST_CONFLICT");
  const next = addRevision(item, { title: "Edited synthetic batch data" });
  await expect(
    run(writer, { action: "batch", records: [next, next] }),
  ).rejects.toMatchObject({
    issues: [
      expect.objectContaining({ code: "DUPLICATE_REVISION", file: "batch[2]" }),
    ],
  });
  expect(() => workspace.detail(writer, target(next))).toThrow(
    "REVISION_UNAVAILABLE",
  );
  await run(writer, { action: "batch", records: [next] });
  expect(workspace.history(item.id, 99).map((row) => row.revision)).toEqual([
    2, 1,
  ]);
  const listed = workspace.list(
    listQuery.parse({ q: "dev20-batch", limit: 1 }),
  );
  expect(listed.next).toEqual(target(item));
  expect(
    workspace.list(listQuery.parse({ q: "dev20-batch", after: listed.next }))
      .items[0]?.revision,
  ).toBe(2);
});

it("requires independent subject, rights and publisher roles, exact revision evidence and current approval", async () => {
  const { workspace, seed, run } = await setup();
  const item = seed.records[1]!;
  const exact = {
    target: target(item),
    fingerprint: workspace.detail(writer, item).fingerprint,
  };
  await expect(run(subject, { action: "submit", ...exact })).rejects.toThrow(
    "FORBIDDEN",
  );
  await run(writer, { action: "submit", ...exact });
  await expect(
    run(
      { ...writer, role: "subject" },
      { action: "review", ...exact, type: "accuracy", outcome: "passed" },
    ),
  ).rejects.toThrow("FORBIDDEN");
  await expect(
    run(publisher, { action: "approve", ...exact }),
  ).rejects.toMatchObject({
    issues: expect.arrayContaining([
      expect.objectContaining({ code: "REVIEW_MISSING" }),
    ]),
  });
  await expect(
    run(rights, {
      action: "review",
      ...exact,
      type: "rights",
      outcome: "passed",
    }),
  ).rejects.toThrow("RIGHTS_NOT_VERIFIED");
  await expect(
    run(subject, {
      action: "review",
      ...exact,
      type: "accuracy",
      outcome: "passed",
      fingerprint: "a".repeat(64),
    }),
  ).rejects.toThrow("REVISION_CHANGED");
  await run(rights, {
    action: "verify-rights",
    ...exact,
    grants: ["rights:s-1"],
  });
  for (const [grant, type] of [
    [subject, "accuracy"],
    [subject, "accessibility"],
    [subject, "risk"],
    [rights, "sources"],
    [rights, "rights"],
  ] as const)
    await run(grant, { action: "review", ...exact, type, outcome: "passed" });
  await expect(
    run({ ...subject, role: "publisher" }, { action: "approve", ...exact }),
  ).rejects.toThrow("FORBIDDEN");
  await run(publisher, {
    action: "approve",
    ...exact,
    expiresBefore: "2026-06-02",
  });
  const next = addRevision(item);
  await run(writer, { action: "batch", records: [next] });
  expect(workspace.detail(writer, next).approvals).toEqual([]);
  await expect(
    run(
      publisher,
      { action: "stage", release: "expired", members: [target(item)] },
      crypto.randomUUID(),
      date + 86_400_000,
    ),
  ).rejects.toMatchObject({
    issues: expect.arrayContaining([
      expect.objectContaining({ code: "APPROVAL_MISSING" }),
    ]),
  });
});

it("submits an exact learning draft without changing its provenance and rejects invalid submission targets", async () => {
  const seed = editorialSeed();
  const listing = record(
    "discipline:editorial-listing",
    "discipline",
    { intro: "Synthetic listing" },
    {
      purpose: "listing",
      slug: "editorial-listing",
      visibility: "listed",
      author: writer.actor,
    },
  );
  const withdrawn = record(
    "concept:editorial-withdrawn",
    "concept",
    { summary: "Synthetic withdrawal" },
    { author: writer.actor },
  );
  const answer = record("answer:editorial-incomplete", "answer", {
    response: "1",
  });
  const incomplete = record(
    "question:editorial-incomplete",
    "question",
    {
      prompt: "Synthetic incomplete exercise",
      type: "numeric",
      practice: { level: 2, difficulty: "introductory" },
    },
    {
      author: writer.actor,
      links: [{ role: "answer", target: target(answer) }],
    },
  );
  seed.records.push(listing, withdrawn, answer, incomplete);
  seed.tombstones.push({
    ...target(withdrawn),
    on: "2026-05-01",
    reason: "retired",
  });
  const { workspace, run } = await setup(seed);
  const draft = seed.records[1]!;
  const command = (item: typeof draft) => ({
    action: "submit",
    target: target(item),
    fingerprint: workspace.detail(writer, item).fingerprint,
  });
  const database = new DatabaseSync(workspace.databasePath, { readOnly: true });
  try {
    const previous = workspace.detail(writer, draft);
    const metadata = database
      .prepare("SELECT body FROM controls WHERE slot=1")
      .get();
    await expect(
      run(writer, { ...command(draft), fingerprint: "a".repeat(64) }),
    ).rejects.toThrow("REVISION_CHANGED");
    await expect(
      run({ role: "writer", actor: "other-writer" }, command(draft)),
    ).rejects.toThrow("FORBIDDEN");
    await expect(run(writer, command(listing))).rejects.toMatchObject({
      issues: [expect.objectContaining({ code: "LISTING_CONTRACT" })],
    });
    await expect(run(writer, command(withdrawn))).rejects.toThrow(
      "REVISION_UNAVAILABLE",
    );
    await expect(run(writer, command(incomplete))).rejects.toThrow(
      "ANSWER_EXPLANATION_REQUIRED",
    );
    const id = crypto.randomUUID();
    const applied = await run(writer, command(draft), id);
    expect(applied).toMatchObject({ state: "IN_REVIEW" });
    expect(await run(writer, command(draft), id)).toEqual(applied);
    const current = workspace.detail(writer, draft);
    expect(current.sources).toEqual(previous.sources);
    expect(current.rights).toEqual(previous.rights);
    expect(current.reviews).toEqual(previous.reviews);
    expect(current.approvals).toEqual(previous.approvals);
    expect(
      database.prepare("SELECT body FROM controls WHERE slot=1").get(),
    ).toEqual(metadata);
  } finally {
    database.close();
  }
});

it("does not activate unapproved candidates and blocks rollback after retirement or withdrawal", async () => {
  const { workspace, seed, run } = await setup();
  const [approved, draft] = seed.records;
  const member = target(approved!);
  await run(publisher, {
    action: "stage",
    release: "release-one",
    members: [member],
  });
  expect((await workspace.preview("release-one")).files[0]?.sha256).toMatch(
    /^[a-f0-9]{64}$/u,
  );
  await run(publisher, { action: "activate", release: "release-one" });
  await expect(
    run(publisher, {
      action: "stage",
      release: "release-rejected",
      members: [target(draft!)],
    }),
  ).rejects.toBeDefined();
  expect((await workspace.active())?.manifest.releaseId).toBe("release-one");
  await run(publisher, {
    action: "stage",
    release: "release-two",
    members: [member],
  });
  await run(publisher, { action: "activate", release: "release-two" });
  await run(operations, { action: "rollback", release: "release-one" });
  expect((await workspace.active())?.manifest.releaseId).toBe("release-one");
  await run(operations, {
    action: "withdraw",
    target: member,
    fingerprint: workspace.detail(operations, member).fingerprint,
    category: "rights",
  });
  expect(await workspace.active()).toBeNull();
  await expect(
    run(operations, { action: "rollback", release: "release-one" }),
  ).rejects.toBeDefined();
  expect(await workspace.active()).toBeNull();
});

it("checks the audit chain and keeps unauthenticated staff and personal data out of the activity stream", async () => {
  const { workspace, run } = await setup();
  await run(writer, {
    action: "batch",
    records: [
      record("concept:dev20-audit", "concept", {
        summary: "Synthetic example",
      }),
    ],
    reason: "Private evidence",
  });
  expect(() => workspace.audit(writer, 99)).toThrow("FORBIDDEN");
  expect(workspace.audit(operations, 99).integrity.valid).toBe(true);
  expect(JSON.stringify(workspace.audit(operations, 99))).not.toContain(
    "Private evidence",
  );
  const db = new DatabaseSync(workspace.databasePath);
  db.prepare("UPDATE audit SET body=? WHERE sequence=1").run("{}");
  db.close();
  expect(workspace.audit(operations, 99).integrity.valid).toBe(false);
  const endpoint = editorialEndpoint(async () => undefined);
  const denied = await endpoint(
    new Request("https://example.invalid/api/account/editorial/studio", {
      method: "POST",
      body: JSON.stringify({ view: "list", role: "publisher" }),
    }),
    { account: "learner", now: date },
  );
  expect(denied.status).toBe(403);
  expect(denied.headers.get("cache-control")).toBe("no-store");
});

it("keeps synthetic translations, release indicators and protected ad contexts separate", async () => {
  const { workspace, seed, run } = await setup();
  const original = seed.records[1]!;
  const translation = record(
    "translation:dev20-ko",
    "translation",
    { translatedTitle: "합성 예시", body: "합성 문장", terminology: ["개정"] },
    { locale: "ko", links: [{ role: "original", target: target(original) }] },
  );
  await run(writer, {
    action: "batch",
    records: [addRevision(original), translation],
  });
  const result = await workspace.stats(date, listQuery.parse({ locale: "ko" }));
  expect(result).toMatchObject({
    synthetic: { records: 1 },
    staleTranslations: 1,
    authored: { records: 0, storedVariants: 0 },
  });
  for (const layout of [
    "assessment",
    "lab",
    "institution",
    "print",
    "login",
    "admin",
    "recovery",
  ] as Layout[])
    expect(canShowAd({ layout, eligible: true })).toBe(false);
  expect(canShowAd({ layout: "lesson", eligible: true })).toBe(true);
  expect(canShowAd({ layout: "lesson", eligible: true, childMode: true })).toBe(
    false,
  );
});
