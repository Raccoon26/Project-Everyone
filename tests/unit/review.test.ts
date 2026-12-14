import { describe, expect, it } from "vitest";
import {
  initialSchedule,
  nextSchedule,
  objectiveRating,
  ratings,
} from "../../packages/review-engine/src/scheduler.ts";
import {
  recommend,
  evidence,
} from "../../packages/review-engine/src/recommend.ts";
import { Progress } from "../../packages/progress-engine/src/progress.ts";
import { memoryStore } from "../../packages/progress-engine/src/store.ts";
import {
  localDay,
  stamp,
  type RecordOf,
  type Context,
} from "../../packages/progress-engine/src/model.ts";
import {
  exportBackup,
  inspectBackup,
} from "../../packages/progress-engine/src/backup.ts";
import {
  mistakeId,
  validReviewEvent,
} from "../../packages/progress-engine/src/review.ts";
import type {
  Facets,
  QuestionRow,
} from "../../packages/assessment-engine/src/contracts.ts";

const day = 86_400_000;
const epoch = Date.parse("2026-01-01T10:00:00Z");
const content = { id: "question:review-sample", revision: 1 };
const concept = { id: "concept:review-sample", revision: 1 };
const learnerContext = {
  discipline: "discipline:01",
  level: 1,
  country: "JP",
  curriculum: { id: "curriculum:synthetic", revision: 2 },
};
const db = () => Progress.open(memoryStore());
type Attempt = RecordOf<"attempt">;
function evaluation(
  status: Attempt["result"]["status"],
  context: Context = learnerContext,
  sessionId: string = crypto.randomUUID(),
  review?: Attempt["review"],
  hint = false,
  question = content,
) {
  const earned =
    status === "CORRECT"
      ? 4
      : status === "INCORRECT"
        ? 0
        : status === "PARTIALLY_CORRECT"
          ? 2
          : undefined;
  return {
    event: {
      version: 1 as const,
      id: crypto.randomUUID(),
      sessionId,
      at: new Date(epoch).toISOString(),
      result: {
        status,
        reason: "verification",
        question,
        evaluator: { id: "dev08-grading", version: 1 } as const,
        assisted: hint,
        score: earned === undefined ? undefined : { earned, maximum: 4 },
      },
      response: { kind: "text" as const, value: "sample" },
    },
    ordinal: 0,
    context,
    assessmentVersion: 1,
    hint,
    explanationViewed: false,
    concepts: [concept],
    review,
  };
}

describe("versioned review scheduling", () => {
  it("recomputes known intervals and keeps elapsed time independent of display zones", () => {
    const first = initialSchedule(epoch);
    expect(
      ratings.map((rating) => nextSchedule(first, rating, epoch).interval),
    ).toEqual([600000, day, day, 7 * day]);
    const good = nextSchedule(first, "good", epoch);
    const late = nextSchedule(good, "again", epoch + 60 * day);
    expect(late).toMatchObject({
      state: "relearning",
      reviewCount: 2,
      lapseCount: 1,
      schedulerVersion: 1,
      parametersVersion: 1,
    });
    expect(() => nextSchedule(late, "easy", epoch)).toThrow();
    expect(localDay(good.dueAt, "Pacific/Honolulu")).not.toBe(
      localDay(good.dueAt, "Pacific/Kiritimati"),
    );
    expect(nextSchedule(first, "good", epoch)).toEqual(good);
    expect(objectiveRating("DEFERRED", false)).toBeUndefined();
    expect(objectiveRating("CORRECT", true)).toBe("hard");
  });
  it("projects only eligible scores, keeps manual items and resolves corrected grades", async () => {
    const store = await db();
    const input = evaluation("INCORRECT");
    const wrong = await store.evaluation(input);
    const id = mistakeId(wrong!.id);
    expect(await store.get(id)).toMatchObject({
      reason: "wrong",
      sourceEvaluation: input.event.id,
    });
    await store.evaluation(input);
    expect((await store.query({ kind: "review-item" })).records).toHaveLength(
      1,
    );
    await store.evaluation(evaluation("PARTIALLY_CORRECT"));
    await store.evaluation(
      evaluation("CORRECT", learnerContext, undefined, undefined, true),
    );
    const pending = await store.evaluation(evaluation("DEFERRED"));
    expect(await store.get(mistakeId(pending!.id))).toBeUndefined();
    await store.review.manual(pending!.id);
    expect(await store.get(mistakeId(pending!.id))).toMatchObject({
      reason: "manual",
    });
    const fixed = evaluation("CORRECT", learnerContext, input.event.sessionId);
    await store.evaluation(fixed);
    expect(await store.get(id)).toMatchObject({
      reason: "resolved",
      sourceEvaluation: fixed.event.id,
    });
    const scheduled = (await store.query({ due: { through: epoch + 2 * day } }))
      .records;
    expect(scheduled.map((row) => row.id)).not.toContain(id);
    await store.review.manual(wrong!.id);
    expect(await store.get(id)).toMatchObject({
      reason: "manual",
      manual: true,
    });
    expect(
      (
        await store.query({
          kind: "evaluation",
          session: input.event.sessionId,
        })
      ).records,
    ).toHaveLength(2);
  });
  it("keeps attempts and schedule events independent of the original score", async () => {
    const store = await db();
    const initial = await store.evaluation(evaluation("INCORRECT"));
    const original = mistakeId(initial!.id);
    const retry = await store.evaluation(
      evaluation("CORRECT", learnerContext, undefined, {
        item: original,
        mode: "same",
      }),
    );
    expect(
      (await store.query({ kind: "review-event" })).records[0],
    ).toMatchObject({
      outcome: {
        kind: "objective",
        attempt: retry!.id,
        status: "CORRECT",
        mode: "same",
      },
    });
    expect(await store.get(initial!.id)).toMatchObject({
      result: { status: "INCORRECT" },
    });
    expect(await store.get(original)).toMatchObject({
      schedule: { reviewCount: 1 },
    });
    await store.evaluation(
      evaluation("INCORRECT", learnerContext, retry!.sessionId, {
        item: original,
        mode: "same",
      }),
    );
    expect(await store.get(original)).toMatchObject({
      schedule: { reviewCount: 1, interval: 600000 },
    });
    expect((await store.query({ kind: "review-event" })).records).toHaveLength(
      1,
    );
    expect(
      await store.review.completed(undefined, undefined, "objective"),
    ).toBe(1);
    expect(await store.review.completed(undefined, undefined, "self")).toBe(0);
    const totals = await store.daily();
    expect(totals[0]?.counts.attempts).toBe(1);
    const splitLearning = await inspectBackup(
      new Blob([await exportBackup(store, new Set(["attempt", "evaluation"]))]),
    );
    const splitReview = await inspectBackup(
      new Blob([
        await exportBackup(store, new Set(["review-item", "review-event"])),
      ]),
    );
    const restored = await db();
    await restored.importRows(splitLearning.records, true);
    await restored.importRows(splitReview.records, false);
    expect(await restored.get(original)).toMatchObject({
      schedule: { reviewCount: 1, interval: 600000 },
    });
    await store.remove({ id: initial!.id });
    expect(await store.get(original)).toBeUndefined();
    expect((await store.query({ kind: "review-event" })).records).toHaveLength(
      0,
    );
  });
  it("uses committed card and session revisions, rejects stale tabs and merges backups once", async () => {
    const storage = memoryStore();
    const first = await Progress.open(storage),
      other = await Progress.open(storage);
    const deck = await first.review.deck({
      title: "Study terms",
      category: "custom",
      context: {},
    });
    const card = await first.review.card(
      {
        front: "Term",
        back: "Meaning",
        context: {},
        form: "recall",
        tags: [],
        decks: [deck.id],
      },
      crypto.randomUUID(),
      0,
      epoch,
    );
    const run = await first.review.startRun([card.id], "custom", 10);
    const request = {
      id: card.id,
      expected: card.revision,
      eventId: crypto.randomUUID(),
      sessionId: run.sessionId,
      position: 0,
      rating: "good" as const,
      at: epoch + day,
    };
    await first.review.rate(request);
    await other.review.rate(request);
    await expect(
      other.review.rate({
        ...request,
        eventId: crypto.randomUUID(),
        rating: "hard",
      }),
    ).rejects.toThrow();
    const stored = (await first.query({ kind: "review-event" })).records[0];
    expect(stored?.kind === "review-event" && validReviewEvent(stored)).toBe(
      true,
    );
    expect(await first.get("review-run")).toMatchObject({
      position: 1,
      active: false,
    });
    const fromBackup = await inspectBackup(
      new Blob([await exportBackup(first)]),
    );
    const restored = await db();
    expect((await restored.importRows(fromBackup.records, true)).inserted).toBe(
      4,
    );
    expect(
      (await restored.importRows(fromBackup.records, false)).inserted,
    ).toBe(0);
    expect(await restored.get(card.id)).toMatchObject({
      schedule: { reviewCount: 1 },
      decks: [deck.id],
    });
    await restored.remove({ id: deck.id });
    expect(await restored.get(card.id)).toMatchObject({ decks: [] });
    await first.reset();
    await expect(
      other.review.rate({ ...request, eventId: crypto.randomUUID() }),
    ).rejects.toThrow();
  });
  it("accepts version 1 backups and checks review linkage atomically", async () => {
    const source = await db();
    const id = crypto.randomUUID();
    await source.personal(
      {
        ...stamp({}, epoch, "UTC"),
        kind: "note",
        id,
        title: "Legacy",
        body: "Original",
        tags: [],
        created: epoch,
      },
      0,
    );
    const backup = await inspectBackup(new Blob([await exportBackup(source)]));
    const restored = await db();
    await restored.importRows(backup.records, true);
    expect(await restored.get(id)).toMatchObject({ title: "Legacy" });
    const initial = await source.evaluation(evaluation("INCORRECT"));
    const item = (await source.get(mistakeId(initial!.id)))!;
    await expect(restored.importRows([item], true)).rejects.toThrow(
      "Invalid review source attempt",
    );
    expect(await restored.get(id)).toMatchObject({ title: "Legacy" });
  });
  it("protects regional comparisons, ranks relevant independent questions, and distinguishes evidence", async () => {
    const facets: Facets = {
      disciplines: ["discipline:01"],
      topics: [],
      courses: [],
      units: [],
      concepts: [concept],
      curricula: [learnerContext.curriculum],
      exams: [],
      scope: { kind: "country", country: "JP" },
      locale: "en",
      level: 1,
      difficulty: "standard",
      type: "numeric",
    };
    const original = { key: content, signature: "first", facets };
    const candidate = (id: string, part: Partial<QuestionRow> = {}) => ({
      key: { id: "question:" + id, revision: 1 },
      title: id,
      facets,
      signature: id,
      ...part,
    });
    const variants = [
      candidate("related"),
      candidate("already"),
      candidate("unrelated", { facets: { ...facets, concepts: [] } }),
      candidate("other-country", {
        facets: { ...facets, scope: { kind: "country", country: "KR" } },
      }),
      candidate("copy", { signature: "first" }),
      candidate("wrong-revision", {
        facets: {
          ...facets,
          curricula: [{ ...learnerContext.curriculum, revision: 1 }],
        },
      }),
    ];
    expect(
      recommend(
        original,
        variants,
        learnerContext,
        new Set(["question:already"]),
      ).map(({ row }) => row.title),
    ).toEqual(["related", "already"]);
    const store = await db();
    const available: Attempt[] = [];
    for (let i = 1; i <= 23; i++) {
      const attempt = await store.evaluation(
        evaluation(
          i % 2 ? "INCORRECT" : "CORRECT",
          {
            ...learnerContext,
            level: i % 10,
            discipline: "discipline:" + String(i).padStart(2, "0"),
            country: i % 2 ? "JP" : "KR",
          },
          undefined,
          undefined,
          false,
          { id: "question:independent-" + i, revision: 1 },
        ),
      );
      if (attempt) available.push(attempt);
    }
    expect(evidence(available.slice(0, 1)).status).toBe("insufficient");
    expect(evidence(available)).toMatchObject({
      count: 23,
      correct: 11,
      status: "needs-practice",
    });
    expect(
      (
        await store.query({
          kind: "review-item",
          scope: "discipline=discipline:23",
        })
      ).records,
    ).toHaveLength(1);
  });
});
