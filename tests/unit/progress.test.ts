import { describe, expect, it } from "vitest";
import {
  clockZone,
  localDay,
  stamp,
  type RecordOf,
} from "../../packages/progress-engine/src/model.ts";
import { memoryStore } from "../../packages/progress-engine/src/store.ts";
import {
  Conflict,
  Progress,
  progressPath,
  showPosition,
} from "../../packages/progress-engine/src/progress.ts";
import {
  activeInterval,
  attemptDetails,
  dateRange,
  goalProgress,
  streak,
  totals,
} from "../../packages/progress-engine/src/statistics.ts";
import {
  csvField,
  exportBackup,
  inspectBackup,
} from "../../packages/progress-engine/src/backup.ts";
import {
  archiveParts,
  prepareArchive,
  stageArchive,
} from "../../packages/progress-engine/src/backup-archive.ts";
import type { EvaluationEvent } from "../../packages/assessment-engine/src/grading/evaluate.ts";

const testDay = Date.parse("2026-12-14T11:00:00Z");
const content = { id: "unit:test-unit", revision: 1 };
const course = { id: "course:test-course", revision: 2 };
const sessionId = crypto.randomUUID();
const request = (
  action: "open" | "navigate" | "complete-request" | "bookmark-request",
  at = testDay,
) => ({
  schemaVersion: 1 as const,
  action,
  eventId: crypto.randomUUID(),
  sessionId,
  context: { discipline: "discipline:01", course },
  content,
  course,
  at,
  zone: "Asia/Tokyo",
  position: "reading-location",
  scroll: 140,
});
const question = { id: "question:local-practice", revision: 1 };
function evaluation(
  status: "CORRECT" | "PARTIALLY_CORRECT" | "DEFERRED",
  earned?: number,
  id = crypto.randomUUID(),
): EvaluationEvent {
  return {
    version: 1,
    id,
    sessionId,
    at: new Date(testDay).toISOString(),
    response: { kind: "text", value: "learner input" },
    result: {
      status,
      reason: "practice",
      question,
      evaluator: { id: "dev08-grading", version: 1 },
      assisted: false,
      score: earned === undefined ? undefined : { earned, maximum: 4 },
      policy: { id: "grading-policy:example", revision: 1 },
    },
  };
}
const stored = async () => Progress.open(memoryStore());
const note = (id = crypto.randomUUID()): RecordOf<"note"> => ({
  ...stamp({}, testDay, "UTC"),
  kind: "note",
  id,
  title: "Personal note",
  body: "Shared profile study notes",
  tags: ["review"],
  created: testDay,
});

describe("local learning progress", () => {
  it("keeps open history distinct from explicit completion and restores an exact revision", async () => {
    const db = await stored();
    const opened = request("open");
    await db.learning(opened);
    await db.learning(opened);
    expect((await db.query({ kind: "event" })).records).toHaveLength(1);
    expect(totals(await db.daily()).completed).toBe(0);
    expect(streak(await db.daily(), "2026-12-14").days).toBe(0);
    await db.learning(request("complete-request"));
    expect(totals(await db.daily()).completed).toBe(1);
    expect(
      showPosition(await db.reading(content, { course }), content),
    ).toMatchObject({ position: "reading-location", scroll: 140 });
    const updated = { ...content, revision: 2 };
    const existing = await db.reading(content, { course });
    expect(showPosition(existing, updated)).toBeUndefined();
    await db.learning({
      ...request("open", testDay + 86400000),
      content: updated,
      requiresReview: true,
    });
    expect(await db.reading(updated, { course })).toMatchObject({
      content: updated,
      completed: 1,
      review: true,
      completedDay: "2026-12-14",
    });
    expect(
      totals(await db.daily("", "2026-12-15", "2026-12-15")).completed,
    ).toBe(0);
    expect(progressPath(updated, course)).toBe(
      "/courses/test-course/units/test-unit/",
    );
  });

  it("atomically rejects conflicting events and retains all disciplines in one store", async () => {
    const db = await stored();
    const open = request("open");
    await db.learning(open);
    await expect(
      db.learning({ ...open, position: "different" }),
    ).rejects.toBeInstanceOf(Conflict);
    for (let i = 1; i <= 23; i++)
      await db.learning({
        ...request("open"),
        sessionId: crypto.randomUUID(),
        content: { id: "unit:sample-" + i, revision: 1 },
        context: {
          discipline: "discipline:" + String(i).padStart(2, "0"),
          level: i % 10,
          country: i % 2 ? "JP" : "KR",
          curriculum: { id: "curriculum:school-" + i, revision: 2 },
        },
      });
    expect(
      (await db.query({ kind: "reading", limit: 100 })).records,
    ).toHaveLength(24);
    expect(
      (await db.query({ kind: "reading", scope: "discipline=discipline:23" }))
        .records[0]?.context.level,
    ).toBe(3);
    expect(
      (await db.query({ kind: "reading", scope: "country=JP", limit: 100 }))
        .records,
    ).toHaveLength(12);
  });

  it("keeps immutable regrading history while computing the latest score only once", async () => {
    const db = await stored();
    const params = {
      ordinal: 0,
      assessmentVersion: 1,
      context: { discipline: "discipline:01" },
      hint: false,
      explanationViewed: false,
      zone: "UTC",
    };
    const first = evaluation("PARTIALLY_CORRECT", 2);
    await db.evaluation({ ...params, event: first });
    await db.evaluation({ ...params, event: first });
    const revised = evaluation("CORRECT", 4);
    revised.prior = first.id;
    await db.evaluation({ ...params, event: revised });
    expect(
      (await db.query({ kind: "evaluation", session: sessionId })).records,
    ).toHaveLength(2);
    expect(totals(await db.daily())).toMatchObject({
      attempts: 1,
      partial: 0,
      correct: 1,
      earned: 4,
      maximum: 4,
    });
    expect(await attemptDetails(db, {})).toEqual({
      independent: 1,
      generated: 0,
      best: 1,
    });
    await db.evaluation({
      ...params,
      ordinal: 1,
      event: evaluation("DEFERRED"),
    });
    expect(totals(await db.daily())).toMatchObject({
      attempts: 2,
      incorrect: 0,
      unscored: 1,
      earned: 4,
    });
    const manifest = await prepareArchive(db, "all");
    const parts: Blob[] = [];
    for await (const part of archiveParts(db, manifest)) parts.push(part);
    const restored = await stored();
    await stageArchive(restored, new Blob(parts));
    const preview = await restored.previewArchive(manifest.sha256, true);
    expect(await restored.restoreArchive(preview)).toEqual({
      inserted: manifest.rows,
      skipped: 0,
    });
    expect(await restored.snapshot()).toEqual(await db.snapshot());
    expect(totals(await restored.daily())).toEqual(totals(await db.daily()));
    const forged = evaluation("CORRECT", 3);
    await expect(db.evaluation({ ...params, event: forged })).rejects.toThrow();
    const attempt = (await db.query({ kind: "attempt" })).records.find(
      (row) => row.kind === "attempt" && row.ordinal === 0,
    )!;
    await db.remove({ id: attempt.id, expected: attempt.revision });
    expect(totals(await db.daily())).toMatchObject({
      attempts: 1,
      correct: 0,
      unscored: 1,
      earned: 0,
    });
    expect(
      (await db.query({ kind: "evaluation", session: sessionId })).records,
    ).toHaveLength(1);
  });

  it("keeps active time across days and rejects overlapping tabs, system suspension and a wall clock jump", async () => {
    const db = await stored();
    const midnight = Date.parse("2026-12-14T15:00:00Z");
    expect(
      activeInterval(
        { mono: 10, wall: 10 },
        { mono: 10020, wall: 50_000 },
        10000,
        true,
      ),
    ).toBeUndefined();
    expect(
      activeInterval(
        { mono: 10, wall: 10 },
        { mono: 75010, wall: 75010 },
        75010,
        true,
      ),
    ).toBeUndefined();
    expect(
      activeInterval(
        { mono: 70_000, wall: 70_000 },
        { mono: 80_000, wall: 80_000 },
        1,
        true,
      ),
    ).toBeUndefined();
    expect(
      activeInterval(
        { mono: 10, wall: 10 },
        { mono: 10010, wall: 10010 },
        10010,
        false,
      ),
    ).toBeUndefined();
    await db.activity({
      sessionId,
      content,
      context: { course },
      start: midnight - 5000,
      end: midnight + 5000,
      zone: "Asia/Tokyo",
    });
    await db.activity({
      sessionId: crypto.randomUUID(),
      context: { course },
      start: midnight,
      end: midnight + 7000,
      zone: "Asia/Tokyo",
    });
    const daily = await db.daily();
    expect(daily.map(({ day, counts }) => [day, counts.milliseconds])).toEqual([
      ["2026-12-14", 5000],
      ["2026-12-15", 7000],
    ]);
    expect(streak(daily, "2026-12-15")).toEqual({
      days: 2,
      current: 2,
      longest: 2,
    });
    expect(
      localDay(Date.parse("2026-03-08T07:01:00Z"), "America/New_York"),
    ).toBe("2026-03-08");
    expect(localDay(midnight - 5000, "America/Los_Angeles")).toBe("2026-12-14");
    expect(dateRange("week", "2026-12-14")).toEqual({
      from: "2026-12-14",
      to: "2026-12-14",
    });
  });

  it("protects notes from stale tabs and full reset prevents stale tabs recreating private data", async () => {
    const store = memoryStore();
    const first = await Progress.open(store);
    const other = await Progress.open(store);
    const input = note();
    const original = await first.personal(input, 0);
    await first.personal({ ...input, body: "Version two" }, original.revision);
    await expect(
      other.personal({ ...input, body: "Competing text" }, original.revision),
    ).rejects.toBeInstanceOf(Conflict);
    expect(await other.get(input.id)).toMatchObject({
      body: "Version two",
      revision: 2,
    });
    await first.reset();
    await expect(other.personal(note(), 0)).rejects.toBeInstanceOf(Conflict);
    expect((await first.query({ kind: "note" })).records).toEqual([]);
  });

  it("exports a checked backup, merges idempotently, rejects tampering and preserves existing conflict data", async () => {
    const original = await stored();
    const input = note();
    await original.personal(input, 0);
    const raw = await exportBackup(original);
    const inspected = await inspectBackup(new Blob([raw]));
    expect(inspected.header.rowCount).toBe(1);
    const next = await stored();
    expect(await next.importRows(inspected.records, false)).toEqual({
      inserted: 1,
      skipped: 0,
    });
    expect(await next.importRows(inspected.records, false)).toEqual({
      inserted: 0,
      skipped: 1,
    });
    await next.personal({ ...input, body: "Local edit" }, 1);
    await expect(
      next.importRows(inspected.records, false),
    ).rejects.toBeInstanceOf(Conflict);
    expect(await next.get(input.id)).toMatchObject({ body: "Local edit" });
    await expect(
      inspectBackup(new Blob([raw.replace("Personal note", "Different note")])),
    ).rejects.toThrow(/checksum/u);
    await expect(
      inspectBackup(new Blob([raw.replace('"version":1', '"version":8')])),
    ).rejects.toThrow(/version/u);
    await next.importRows(inspected.records, true);
    expect(await next.get(input.id)).toMatchObject({
      body: input.body,
      revision: 1,
    });
    await next.remove({ id: input.id, expected: 1 });
    expect(await next.importRows(inspected.records, false)).toEqual({
      inserted: 0,
      skipped: 1,
    });
    expect(
      (await next.query({ kind: "tombstone" })).records[0],
    ).not.toHaveProperty("body");
    expect(csvField("  +plain text")).toBe('"\'  +plain text"');
  });

  it("holds progress and goal counts separate from visits", async () => {
    const db = await stored();
    const goal = {
      ...stamp({ course }, testDay, clockZone()),
      id: crypto.randomUUID(),
      kind: "goal" as const,
      title: "Complete one unit",
      metric: "units" as const,
      period: "range" as const,
      from: "2026-12-14",
      to: "2026-12-14",
      target: 1,
      active: true,
      checked: false,
    };
    await db.learning(request("open"));
    expect(await goalProgress(db, goal, "2026-12-14")).toEqual({
      value: 0,
      done: false,
    });
    await db.learning(request("complete-request"));
    expect(await goalProgress(db, goal, "2026-12-14")).toEqual({
      value: 1,
      done: true,
    });
    await db.remove({ scope: "discipline=discipline:01" });
    expect(totals(await db.daily()).completed).toBe(0);
  });
});
