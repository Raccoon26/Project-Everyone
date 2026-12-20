import { identity, type ContentKey } from "../../content-schema/src/model.ts";
import { examId, examResultId, planningRecords, planLink } from "./planning.ts";
import type { EvaluationEvent } from "../../assessment-engine/src/grading/evaluate.ts";
import type { LearningEvent } from "../../learning-engine/src/events.ts";
import { checkBackupLinks } from "./backup-links.ts";
import {
  attemptId,
  localDay,
  rows,
  sameRevision,
  stamp,
  type Context,
  type Kind,
  type RecordOf,
  type Row,
} from "./model.ts";
import {
  metrics,
  scopes,
  Conflict,
  type Counts,
  type Daily,
  type Search,
  type Store,
  type Transaction,
} from "./store.ts";
import {
  isReviewItem,
  projectMistake,
  rebuildObjectiveSchedule,
  recordObjective,
  reviewRecords,
  reviewRef,
  validReviewEvent,
} from "./review.ts";

export { Conflict } from "./store.ts";
export const emptyCounts = (): Counts =>
  Object.fromEntries(metrics.map((key) => [key, 0])) as Counts;
export function addCounts(dst: Counts, src: Counts, factor = 1) {
  for (const name of metrics) dst[name] += factor * src[name];
  return dst;
}
const epochKey = "generation";
export const backupRevisionKey = "backup-source-revision";
export const restoreWork = "restore:";
export const restoreRows = restoreWork + "row:";
export type RestorePlan = {
  identity: string;
  sourceRevision: string | undefined;
  replace: boolean;
  total: number;
  duplicates: number;
  conflicts: number;
  unavailable: number;
  examples: string[];
};
const positionKey = (content: ContentKey, context: Context) =>
  "r:" + (context.course?.id ?? "independent") + "~" + content.id;
async function bookmarkKey(content: ContentKey, position?: string) {
  if (!position) return "b:" + content.id;
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(position)),
  );
  return (
    "b:" +
    content.id +
    "~" +
    Array.from(bytes.slice(0, 16), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("")
  );
}
const stable = (value: unknown): string => {
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .sort(([a], [b]) => a.localeCompare(b, "en"))
        .map(([key, entry]) => JSON.stringify(key) + ":" + stable(entry))
        .join(",") +
      "}"
    );
  return JSON.stringify(value) ?? "null";
};
export const sameData = (a: unknown, b: unknown) => stable(a) === stable(b);
export const canonicalBackupRecord = (row: Row) => stable(row);

function contribution(row: Row) {
  const counts = emptyCounts();
  if (row.kind === "session") {
    counts.sessions = 1;
  } else if (row.kind === "event") {
    if (row.action === "active-time") counts.milliseconds = row.milliseconds!;
  } else if (row.kind === "reading" && row.completed !== undefined) {
    counts.completed = 1;
  } else if (row.kind === "attempt" && !row.review) {
    const { status, assisted, score } = row.result;
    counts.attempts = 1;
    counts.generated = Number(Boolean(row.result.replay));
    counts.assisted = Number(assisted || row.hint);
    if (!score || counts.assisted) counts.unscored = 1;
    else {
      counts.earned = score.earned;
      counts.maximum = score.maximum;
      counts.scored = 1;
      counts.ratio = score.earned / score.maximum;
      if (status === "CORRECT") counts.correct = 1;
      if (status === "INCORRECT") counts.incorrect = 1;
      if (status === "PARTIALLY_CORRECT") counts.partial = 1;
    }
  }
  return counts;
}

function mutation(tx: Transaction) {
  const pending = new Map<string, Daily>();
  async function delta(row: Row, factor: number) {
    const counts = contribution(row);
    if (!metrics.some((key) => counts[key])) return;
    const day =
      row.kind === "reading" ? (row.completedDay ?? row.day) : row.day;
    for (const scope of ["", ...scopes(row)]) {
      const id = scope + "|" + day;
      const value = pending.get(id) ??
        (await tx.daily(id)) ?? { id, scope, day, counts: emptyCounts() };
      addCounts(value.counts, counts, factor);
      // Cancel floating arithmetic noise after removing prior scores.
      for (const key of ["ratio", "earned", "maximum"] as const)
        if (Math.abs(value.counts[key]) < 1e-9) value.counts[key] = 0;
      pending.set(id, value);
    }
  }
  return {
    async put(row: Row, existing?: Row) {
      if (existing) await delta(existing, -1);
      await tx.put(row);
      await delta(row, 1);
    },
    async insertBatch(rows: Row[]) {
      await Promise.all(rows.map((row) => tx.put(row)));
      for (const row of rows) await delta(row, 1);
    },
    async remove(row: Row) {
      await delta(row, -1);
      await tx.remove(row.id);
    },
    async flush() {
      for (const daily of pending.values()) await tx.saveDaily(daily);
      pending.clear();
    },
  };
}
const contributed = (daily: Daily) =>
  metrics.some((field) => daily.counts[field] > 1e-9);
export const isLearningDay = ({ counts }: Daily) =>
  counts.milliseconds > 0 || counts.completed > 0 || counts.attempts > 0;

export async function* scanRows(tx: Transaction, search: Search = {}) {
  let after = search.after;
  do {
    const page = await tx.query({
      ...search,
      limit: 1000,
      after,
      ascending: true,
    });
    for (const row of page.records) yield row;
    after = page.next;
  } while (after);
}
/** Cursor and acknowledgement contract reserved for incremental account data. */
export type TransferCursor = {
  profileId: string;
  cursor?: string;
  acknowledge?: string;
};
export type LearningRequest = LearningEvent & {
  eventId: string;
  sessionId: string;
  context: Context;
  at: number;
  zone: string;
  scroll?: number;
  requiresReview?: boolean;
};
type Draft = RecordOf<"draft">;
type Personal = RecordOf<"note"> | RecordOf<"bookmark"> | RecordOf<"goal">;
type EvaluationInput = {
  event: EvaluationEvent;
  ordinal: number;
  context: Context;
  assessmentVersion: number;
  assessment?: RecordOf<"attempt">["assessment"];
  hint: boolean;
  explanationViewed: boolean;
  milliseconds?: number;
  zone?: string;
  review?: RecordOf<"attempt">["review"];
  concepts?: RecordOf<"attempt">["result"]["concepts"];
  misconceptionTags?: string[];
};

export class Progress {
  readonly store: Store;
  readonly review: ReturnType<typeof reviewRecords>;
  readonly planning: ReturnType<typeof planningRecords>;
  private generation: string;
  private constructor(store: Store, generation: string) {
    this.store = store;
    this.generation = generation;
    this.review = reviewRecords(store, (work) => this.write(work));
    this.planning = planningRecords(store, (work) => this.write(work));
  }
  static async open(store: Store) {
    const generation = await store.transaction(true, async (tx) => {
      const existing = await tx.meta<string>(epochKey);
      if (await tx.meta("rebuild")) {
        const update = mutation(tx);
        for await (const row of scanRows(tx)) await update.put(row);
        await update.flush();
        await tx.setMeta("rebuild", false);
      }
      if (existing) return existing;
      const id = crypto.randomUUID();
      await tx.setMeta(epochKey, id);
      return id;
    });
    return new Progress(store, generation);
  }

  private write<T>(
    work: (tx: Transaction, update: ReturnType<typeof mutation>) => Promise<T>,
  ) {
    return this.store.transaction(true, async (tx) => {
      if ((await tx.meta(epochKey)) !== this.generation)
        throw new Conflict("The local study database was replaced");
      const update = mutation(tx);
      const result = await work(tx, update);
      await update.flush();
      await tx.setMeta(backupRevisionKey, crypto.randomUUID());
      return result;
    });
  }
  query(search: Search) {
    return this.store.transaction(false, (tx) => tx.query(search));
  }
  get(id: string) {
    return this.store.transaction(false, (tx) => tx.get(id));
  }

  profile() {
    return this.write(async (tx, update) => {
      const selected = await tx.meta<string>("profile");
      const existing = selected && (await tx.get(selected));
      if (existing && existing.kind === "profile") return existing;
      const profileId = crypto.randomUUID();
      const row = rows.parse({
        ...stamp(),
        kind: "profile",
        id: "profile:" + profileId,
        profileId,
        created: Date.now(),
        preferences: {},
      }) as RecordOf<"profile">;
      await update.put(row);
      await tx.setMeta("profile", row.id);
      return row;
    });
  }

  reading(content: ContentKey, context: Context) {
    return this.get(positionKey(content, context)) as Promise<
      RecordOf<"reading"> | undefined
    >;
  }
  async learning(request: LearningRequest) {
    if (
      request.schemaVersion !== 1 ||
      ![
        "open",
        "navigate",
        "explanation-level",
        "complete-request",
        "bookmark-request",
        "restore-position-request",
      ].includes(request.action)
    )
      throw new Error("Invalid learning request");
    const context = {
      ...request.context,
      course: request.course ?? request.context.course,
    };
    const base = stamp(context, request.at, request.zone);
    const row = rows.parse({
      ...base,
      id: request.eventId,
      kind: "event",
      action: request.action,
      content: request.content,
      sessionId: request.sessionId,
      position: request.position,
      scroll: request.scroll,
      explanation: request.level,
    });
    const bookmarkId =
      request.action === "bookmark-request"
        ? await bookmarkKey(request.content, request.position)
        : undefined;
    return this.write(async (tx, update) => {
      const id = positionKey(request.content, context);
      const stored = await tx.get(id);
      const current = stored?.kind === "reading" ? stored : undefined;
      const existing = await tx.get(row.id);
      if (existing) {
        if (!sameData(existing, row))
          throw new Conflict("Different requests share an event ID");
        return current;
      }
      if (await tx.get("t:" + row.id)) return current;
      await update.put(row);
      if (request.action === "restore-position-request") return current;
      if (bookmarkId) {
        const key = bookmarkId;
        const bookmark = await tx.get(key);
        if (bookmark) await this.removeRow(tx, update, bookmark);
        else {
          await tx.remove("t:" + key);
          await update.put(
            rows.parse({
              ...base,
              kind: "bookmark",
              id: key,
              content: request.content,
              title: "Reading",
              tags: [],
              position: request.position,
            }),
          );
        }
        return current;
      }
      await this.openSession(
        tx,
        update,
        request.sessionId,
        base,
        request.content,
      );
      const same = current && sameRevision(current.content, request.content);
      const next = rows.parse({
        ...base,
        id,
        kind: "reading",
        content: request.content,
        sessionId: request.sessionId,
        position: request.position ?? (same ? current.position : undefined),
        scroll: request.scroll ?? (same ? current.scroll : undefined),
        explanation: request.level ?? current?.explanation,
        completed:
          request.action === "complete-request"
            ? request.content.revision
            : current?.completed,
        completedDay:
          request.action === "complete-request" &&
          current?.completed !== request.content.revision
            ? base.day
            : current?.completedDay,
        review:
          request.action !== "complete-request" &&
          (Boolean(current?.review) ||
            Boolean(
              request.requiresReview &&
              current?.completed !== undefined &&
              current.completed < request.content.revision,
            )),
        revision: (current?.revision ?? 0) + 1,
      }) as RecordOf<"reading">;
      if (current && current.at > next.at) return current;
      await tx.remove("t:" + id);
      await update.put(next, current);
      return next;
    });
  }

  private async openSession(
    tx: Transaction,
    update: ReturnType<typeof mutation>,
    sessionId: string,
    base: ReturnType<typeof stamp>,
    content?: ContentKey,
  ) {
    const key = "s:" + sessionId;
    const exists = await tx.get(key);
    if (exists?.kind === "session") return exists;
    const record = rows.parse({
      ...base,
      id: key,
      kind: "session",
      sessionId,
      content,
      started: base.at,
      lastActivity: base.at,
    }) as RecordOf<"session">;
    await update.put(record);
    return record;
  }

  async activity(input: {
    sessionId: string;
    content?: ContentKey;
    context: Context;
    start: number;
    end: number;
    zone: string;
  }) {
    const { sessionId, content, context, start, end, zone } = input;
    const wall = Math.floor(end - start);
    if (wall < 1 || wall > 15_000) return 0;
    return this.write(async (tx, update) => {
      const lease = (await tx.meta<number>("active-until")) ?? 0;
      const low = Math.max(start, lease > end + 60_000 ? start : lease);
      if (low >= end) return 0;
      const session = await this.openSession(
        tx,
        update,
        sessionId,
        stamp(context, low, zone),
        content,
      );
      if (session.ended !== undefined) return 0;
      let from = low;
      while (from < end) {
        let until = end;
        if (localDay(from, zone) !== localDay(end - 1, zone)) {
          let left = from + 1,
            right = end;
          while (left < right) {
            const mid = Math.floor((left + right) / 2);
            if (localDay(mid, zone) === localDay(from, zone)) left = mid + 1;
            else right = mid;
          }
          until = left;
        }
        const day = stamp(context, until - 1, zone);
        await update.put(
          rows.parse({
            ...day,
            kind: "event",
            id: crypto.randomUUID(),
            action: "active-time",
            content,
            sessionId,
            milliseconds: until - from,
          }),
        );
        from = until;
      }
      await tx.put({
        ...session,
        lastActivity: Math.max(session.lastActivity, end),
        revision: session.revision + 1,
      });
      await tx.setMeta("active-until", end);
      return end - low;
    });
  }
  closeSession(sessionId: string, at = Date.now()) {
    return this.write(async (tx) => {
      const row = await tx.get("s:" + sessionId);
      if (row?.kind === "session" && row.ended === undefined)
        await tx.put({
          ...row,
          ended: Math.max(row.lastActivity, at),
          revision: row.revision + 1,
        });
    });
  }

  saveDraft(input: Draft, expected: number) {
    const candidate = rows.parse({ ...input, revision: expected + 1 });
    if (candidate.kind !== "draft") throw new Error("Expected draft");
    return this.write(async (tx, update) => {
      const old = await tx.get(candidate.id);
      if (
        (old?.revision ?? 0) !== expected ||
        (await tx.get("t:" + candidate.id))
      )
        throw new Conflict("Another tab changed the practice session");
      await update.put(candidate);
      return candidate;
    });
  }

  evaluation(input: EvaluationInput) {
    const {
      event,
      ordinal,
      context,
      assessmentVersion,
      assessment,
      hint,
      explanationViewed,
      milliseconds,
      review,
      concepts,
      misconceptionTags,
    } = input;
    if (event.version !== 1) throw new Error("Unsupported evaluation event");
    const id = attemptId(event.sessionId, ordinal);
    const {
      status,
      reason,
      question,
      evaluator,
      score,
      answer,
      policy,
      rubric,
      replay,
      assisted,
    } = event.result;
    // The assessment body, correct values and generated feedback stay in the approved material.
    const result = {
      status,
      reason,
      question,
      evaluator,
      score,
      answer,
      policy,
      rubric,
      replay,
      assisted,
      concepts,
      misconceptionTags,
    };
    const base = stamp(context, Date.parse(event.at), input.zone);
    return this.write(async (tx, update) => {
      const assessmentSession = await tx.get(examId(event.sessionId));
      if (assessment || assessmentSession) {
        const session = assessmentSession;
        const picked =
          session?.kind === "exam-session" && session.entries[ordinal];
        if (
          !assessment ||
          session?.kind !== "exam-session" ||
          session.phase === "active" ||
          session.reason === "unavailable" ||
          (session.reason === "expired" &&
            session.blueprint.time.expiration === "end") ||
          (session.blueprint.purpose === "diagnostic") !==
            (assessment === "diagnostic") ||
          !picked ||
          picked.excluded ||
          !sameRevision(picked.key, result.question) ||
          (picked.policy &&
            result.policy &&
            !sameRevision(picked.policy, result.policy)) ||
          !sameData(picked.replay, result.replay) ||
          !sameData(picked.response, event.response)
        )
          throw new Conflict(
            "Assessment grading requires an exact sealed submission",
          );
      }
      const prior = await tx.get(id);
      const current = prior?.kind === "attempt" ? prior : undefined;
      const evaluated = rows.parse({
        ...base,
        kind: "evaluation",
        id: event.id,
        content: result.question,
        sessionId: event.sessionId,
        attempt: id,
        prior: event.prior ?? current?.resultId,
        result,
        response: event.response,
      });
      if (evaluated.kind !== "evaluation")
        throw new Error("Expected evaluation event");
      const duplicate = await tx.get(event.id);
      if (duplicate) {
        if (
          duplicate.kind !== "evaluation" ||
          duplicate.attempt !== id ||
          duplicate.at !== evaluated.at ||
          (event.prior !== undefined && event.prior !== duplicate.prior) ||
          !sameData(duplicate.result, result) ||
          !sameData(duplicate.response, event.response)
        )
          throw new Conflict("Conflicting evaluation event ID");
        return current;
      }
      if ((await tx.get("t:" + id)) || (await tx.get("t:" + event.id)))
        throw new Conflict("This attempt was removed");
      if (event.prior && event.prior !== current?.resultId)
        throw new Conflict("The evaluation changed");
      if (current) {
        if (
          assessmentVersion !== current.assessmentVersion ||
          !sameRevision(current.content, result.question) ||
          !sameData(current.result.replay, result.replay)
        )
          throw new Conflict("The recorded question is a different instance");
        if (
          sameData(current.result, result) &&
          sameData(current.response, event.response) &&
          current.hint === hint &&
          current.explanationViewed === explanationViewed
        )
          return current;
      }
      await update.put(evaluated);
      const attempt = rows.parse({
        ...base,
        at: current?.at ?? base.at,
        day: current?.day ?? base.day,
        zone: current?.zone ?? base.zone,
        id,
        kind: "attempt",
        content: result.question,
        sessionId: event.sessionId,
        ordinal,
        assessmentVersion,
        assessment,
        response: event.response,
        result,
        resultId: evaluated.id,
        hint,
        explanationViewed,
        milliseconds,
        review: current?.review ?? review,
        revision: (current?.revision ?? 0) + 1,
      }) as RecordOf<"attempt">;
      await update.put(attempt, current);
      await projectMistake(tx, attempt, evaluated.at);
      await recordObjective(tx, attempt, evaluated.at);
      return attempt;
    });
  }

  personal(input: Personal, expected: number) {
    const row = rows.parse({ ...input, revision: expected + 1 });
    return this.write(async (tx, update) => {
      const current = await tx.get(row.id);
      if (
        (current?.revision ?? 0) !== expected ||
        (await tx.get("t:" + row.id))
      )
        throw new Conflict("Another tab edited this record");
      if (current && current.kind !== row.kind)
        throw new Conflict("Another record uses this identifier");
      await update.put(row, current);
      return row as Personal;
    });
  }

  private async removeRow(
    tx: Transaction,
    update: ReturnType<typeof mutation>,
    row: Row,
  ) {
    await update.remove(row);
    await tx.put(
      rows.parse({
        ...stamp(),
        kind: "tombstone",
        id: "t:" + row.id,
        removed: row.id,
        generation: this.generation,
      }),
    );
  }

  remove(options: {
    id?: string;
    expected?: number;
    scope?: string;
    from?: string;
    to?: string;
  }) {
    if (!options.id && !options.scope && !options.from && !options.to)
      throw new Error("Choose a deletion scope");
    return this.write(async (tx, update) => {
      let deleted = 0;
      const removingExams = new Set<string>();
      const remove = async (row: Row) => {
        const current = await tx.get(row.id);
        if (!current) return;
        row = current;
        if (row.kind === "profile" || row.kind === "tombstone") return;
        if (row.kind === "study-plan") {
          for await (const item of scanRows(tx, { scope: planLink(row.id) }))
            await this.removeRow(tx, update, item);
        }
        if (row.kind === "learning-path") {
          for await (const item of scanRows(tx, { scope: "pathway=" + row.id }))
            await this.removeRow(tx, update, item);
        }
        if (row.kind === "exam-session") {
          removingExams.add(row.sessionId);
          const result = await tx.get(examResultId(row.sessionId));
          if (result) await this.removeRow(tx, update, result);
          for await (const attempt of scanRows(tx, {
            kind: "attempt",
            session: row.sessionId,
          }))
            await remove(attempt);
        }
        if (row.kind === "review-event" && row.outcome.kind === "objective") {
          const item = await tx.get(row.item);
          await this.removeRow(tx, update, row);
          if (item?.kind === "review-item")
            await rebuildObjectiveSchedule(tx, item, Date.now());
          deleted++;
          return;
        }
        if (row.kind === "attempt") {
          if (row.assessment && !removingExams.has(row.sessionId)) {
            const result = await tx.get(examResultId(row.sessionId));
            if (result?.kind === "exam-result")
              await this.removeRow(tx, update, result);
            const exam = await tx.get(examId(row.sessionId));
            if (exam?.kind === "exam-session") {
              const entries = exam.entries.map((item, index) =>
                index === row.ordinal
                  ? { ...item, response: undefined, excluded: true }
                  : item,
              );
              await tx.put({
                ...exam,
                entries,
                revision: exam.revision + 1,
                phase: "sealed",
                reason: "unavailable",
              });
            }
          }
          for await (const extra of scanRows(tx, { scope: reviewRef(row.id) }))
            await remove(extra);
          for await (const extra of scanRows(tx, {
            kind: "evaluation",
            session: row.sessionId,
            filter: (record) =>
              record.kind === "evaluation" && record.attempt === row.id,
          }))
            await this.removeRow(tx, update, extra);
          const draft = await tx.get("d:" + row.sessionId);
          if (draft?.kind === "draft") await this.removeRow(tx, update, draft);
        }
        if (isReviewItem(row)) {
          for await (const extra of scanRows(tx, {
            kind: "review-event",
            scope: reviewRef(row.id),
          }))
            await this.removeRow(tx, update, extra);
        }
        if (
          row.kind === "review-deck" ||
          row.kind === "note" ||
          row.kind === "bookmark"
        ) {
          for await (const card of scanRows(tx, {
            kind: "review-card",
            scope: reviewRef(row.id),
          }))
            if (card.kind === "review-card")
              await tx.put({
                ...card,
                revision: card.revision + 1,
                decks: card.decks.filter((id) => id !== row.id),
                linked: card.linked === row.id ? undefined : card.linked,
              });
        }
        if (row.kind === "reading") {
          for await (const linked of scanRows(tx, {
            kind: "event",
            content: row.content.id,
            filter: (entry) =>
              entry.context.course?.id === row.context.course?.id,
          }))
            await this.removeRow(tx, update, linked);
        }
        await this.removeRow(tx, update, row);
        if (
          row.kind === "event" &&
          row.content &&
          row.action !== "active-time"
        ) {
          const recordId = positionKey(row.content, row.context);
          const projection = await tx.get(recordId);
          if (
            projection?.kind === "reading" &&
            (projection.at === row.at || row.action === "complete-request")
          ) {
            const course = row.context.course?.id;
            const sameCourse = (entry: Row): entry is RecordOf<"event"> =>
              entry.kind === "event" &&
              entry.context.course?.id === course &&
              ![
                "active-time",
                "bookmark-request",
                "restore-position-request",
              ].includes(entry.action);
            const related = {
              kind: "event" as const,
              content: row.content.id,
              limit: 1,
            };
            const latest = (await tx.query({ ...related, filter: sameCourse }))
              .records[0];
            const lastComplete = (
              await tx.query({
                ...related,
                filter: (entry) =>
                  sameCourse(entry) && entry.action === "complete-request",
              })
            ).records[0];
            if (latest?.kind === "event" && latest.content) {
              await update.put(
                {
                  ...projection,
                  at: latest.at,
                  day: latest.day,
                  zone: latest.zone,
                  context: latest.context,
                  content: latest.content,
                  sessionId: latest.sessionId,
                  position: latest.position,
                  scroll: latest.scroll,
                  explanation: latest.explanation,
                  completed: lastComplete?.content?.revision,
                  completedDay: lastComplete?.day,
                  revision: projection.revision + 1,
                },
                projection,
              );
            } else await this.removeRow(tx, update, projection);
          }
        }
        deleted++;
      };
      if (options.id) {
        const row = await tx.get(options.id);
        if (
          row &&
          (options.expected === undefined || row.revision === options.expected)
        )
          await remove(row);
        else if (options.expected !== undefined)
          throw new Conflict("Another tab changed this record");
      } else
        for await (const row of scanRows(tx, {
          scope: options.scope,
          from: options.from,
          to: options.to,
          filter: (entry) => entry.kind !== "evaluation",
        }))
          await remove(row);
      return deleted;
    });
  }

  async reset() {
    const id = crypto.randomUUID();
    await this.write(async (tx) => {
      await tx.clear();
      await tx.setMeta(epochKey, id);
    });
    this.generation = id;
  }

  daily(scope = "", from = "0000-01-01", to = "9999-12-31") {
    return this.store.transaction(false, async (tx) =>
      (await tx.dailyRange(scope, from, to)).filter(contributed),
    );
  }

  async snapshot(
    kinds?: ReadonlySet<Kind>,
    include: (row: Row) => boolean = () => true,
    visit?: (row: Row) => void,
  ) {
    return this.store.transaction(false, async (tx) => {
      const records: Row[] = [];
      for await (const row of scanRows(tx, {
        filter: (entry) => (!kinds || kinds.has(entry.kind)) && include(entry),
      })) {
        visit?.(row);
        records.push(row);
      }
      return records;
    });
  }

  async previewArchive(
    identity: string,
    replace: boolean,
    signal?: AbortSignal,
  ) {
    return this.store.transaction(false, async (tx): Promise<RestorePlan> => {
      const ready = await tx.backup.get<{ identity: string; scope: string }>(
        restoreWork + "ready",
      );
      if (ready?.identity !== identity)
        throw new Conflict("The staged backup changed");
      if (replace && ready.scope !== "all")
        throw new Conflict("A scoped backup can only be merged");
      const sourceRevision = await tx.meta<string>(backupRevisionKey);
      const plan: RestorePlan = {
        identity,
        sourceRevision,
        replace,
        total: 0,
        duplicates: 0,
        conflicts: 0,
        unavailable: 0,
        examples: [],
      };
      const staged = (id: string) => tx.backup.get<Row>(restoreRows + id);
      const lookup = async (id: string) => {
        const previous = replace ? undefined : await tx.get(id);
        if (previous) return previous;
        if (
          (await staged("t:" + id)) ||
          (!replace && (await tx.get("t:" + id)))
        )
          return undefined;
        return staged(id);
      };
      let cursor: string | undefined;
      for (;;) {
        signal?.throwIfAborted();
        const page: { key: string; value: Row }[] = await tx.backup.page<Row>(
          restoreRows,
          cursor,
        );
        if (!page.length) break;
        const results = await Promise.all(
          page.map(async ({ value: row }) => {
            signal?.throwIfAborted();
            const [previous, removed, stagedRemoval, localRemoval] =
              await Promise.all([
                replace ? undefined : tx.get(row.id),
                row.kind === "tombstone" && !replace
                  ? tx.get(row.removed)
                  : undefined,
                staged("t:" + row.id),
                replace ? undefined : tx.get("t:" + row.id),
              ]);
            if (previous && sameData(previous, row))
              return "duplicates" as const;
            if (previous || removed) return "conflicts" as const;
            if (stagedRemoval || localRemoval) return "duplicates" as const;
            try {
              await checkBackupLinks(row, lookup, sameData);
            } catch {
              return "unavailable" as const;
            }
          }),
        );
        plan.total += page.length;
        for (const [index, status] of results.entries()) {
          if (!status) continue;
          plan[status]++;
          if (status !== "duplicates" && plan.examples.length < 8)
            plan.examples.push(page[index]!.value.id);
        }
        cursor = page.at(-1)!.key;
      }
      return plan;
    });
  }

  async restoreArchive(
    plan: RestorePlan,
    signal?: AbortSignal,
    onProgress?: (rows: number) => void,
  ) {
    if (plan.unavailable || plan.conflicts)
      throw new Conflict("Resolve the backup conflicts first");
    const generation = plan.replace ? crypto.randomUUID() : this.generation;
    const result = await this.write(async (tx, update) => {
      const ready = await tx.backup.get<{ identity: string; scope: string }>(
        restoreWork + "ready",
      );
      if (
        ready?.identity !== plan.identity ||
        (plan.replace && ready.scope !== "all") ||
        (await tx.meta(backupRevisionKey)) !== plan.sourceRevision
      )
        throw new Conflict(
          "Study records or staged backup changed since preview",
        );
      if (plan.replace) {
        await tx.clear();
        await tx.setMeta(epochKey, generation);
      }
      let visited = 0,
        inserted = 0,
        skipped = 0,
        importsAttempts = false;
      let cursor: string | undefined;
      const staged = (id: string) => tx.backup.get<Row>(restoreRows + id);
      for (;;) {
        signal?.throwIfAborted();
        const page: { key: string; value: Row }[] = await tx.backup.page<Row>(
          restoreRows,
          cursor,
        );
        if (!page.length) break;
        const additions = await Promise.all(
          page.map(async ({ value: row }) => {
            signal?.throwIfAborted();
            const [current, localRemoval, stagedRemoval, removed] =
              await Promise.all([
                // Replacement already cleared the live rows. The staged archive
                // has strictly ordered, unique IDs, so only its tombstones can
                // suppress an incoming row. The final readback still verifies
                // every restored row and reference inside this transaction.
                plan.replace ? undefined : tx.get(row.id),
                plan.replace ? undefined : tx.get("t:" + row.id),
                staged("t:" + row.id),
                row.kind === "tombstone" ? tx.get(row.removed) : undefined,
              ]);
            if (current && !sameData(current, row))
              throw new Conflict(
                "A backup record conflicts with an existing record",
              );
            if (current || localRemoval || stagedRemoval) return undefined;
            if (removed)
              throw new Conflict("The backup removes an existing record");
            return row;
          }),
        );
        signal?.throwIfAborted();
        const rows = additions.filter((row) => row !== undefined);
        await update.insertBatch(rows);
        const profile = rows.find((row) => row.kind === "profile");
        if (profile && !(await tx.meta("profile")))
          await tx.setMeta("profile", profile.id);
        importsAttempts ||= rows.some((row) => row.kind === "attempt");
        visited += page.length;
        inserted += rows.length;
        skipped += page.length - rows.length;
        await update.flush();
        cursor = page.at(-1)!.key;
        onProgress?.(visited);
      }
      if (visited !== plan.total || skipped !== plan.duplicates)
        throw new Conflict("The restore preview changed");
      cursor = undefined;
      for (;;) {
        signal?.throwIfAborted();
        const page: { key: string; value: Row }[] = await tx.backup.page<Row>(
          restoreRows,
          cursor,
        );
        if (!page.length) break;
        await Promise.all(
          page.map(async ({ value: row }) => {
            signal?.throwIfAborted();
            const actual = await tx.get(row.id);
            if (!actual && !(await tx.get("t:" + row.id)))
              throw new Error("Restored record missing");
            if (actual) {
              if (!sameData(actual, row))
                throw new Error("Restored record changed");
              await checkBackupLinks(actual, (id) => tx.get(id), sameData);
            }
          }),
        );
        cursor = page.at(-1)!.key;
      }
      if (importsAttempts) await tx.setMeta("review-backfill", null);
      signal?.throwIfAborted();
      await tx.backup.clear(restoreWork);
      return { inserted, skipped };
    });
    this.generation = generation;
    return result;
  }

  async importRows(records: Row[], replace: boolean, signal?: AbortSignal) {
    const id = replace ? crypto.randomUUID() : this.generation;
    const imported = await this.write(async (tx, update) => {
      if (replace) {
        await tx.clear();
        await tx.setMeta(epochKey, id);
      }
      const ids = new Set(records.map((record) => record.id));
      const removed = new Set(
        records
          .filter((record) => record.kind === "tombstone")
          .map((row) => row.removed),
      );
      let inserted = 0,
        skipped = 0;
      const review = [];
      const planning = [];
      let importsAttempts = false;
      for (const row of records) {
        signal?.throwIfAborted();
        const old = await tx.get(row.id);
        if (old) {
          if (!sameData(row, old))
            throw new Conflict(
              "A backup record conflicts with an existing record",
            );
          skipped++;
          continue;
        }
        if (removed.has(row.id) || (await tx.get("t:" + row.id))) {
          skipped++;
          continue;
        }
        if (row.kind === "tombstone" && (await tx.get(row.removed)))
          throw new Conflict("The backup removes an existing record");
        if (
          row.kind === "evaluation" &&
          row.prior &&
          !ids.has(row.prior) &&
          !(await tx.get(row.prior))
        )
          throw new Error("Missing prior evaluation");
        if (
          row.kind === "attempt" &&
          !ids.has(row.resultId) &&
          !(await tx.get(row.resultId))
        )
          throw new Error("Missing latest evaluation");
        await update.put(row);
        if (row.kind === "attempt") importsAttempts = true;
        if (
          row.kind === "study-task" ||
          row.kind === "plan-event" ||
          row.kind === "exam-result" ||
          (row.kind === "attempt" && row.assessment)
        )
          planning.push(row);
        if (
          row.kind === "review-item" ||
          row.kind === "review-card" ||
          row.kind === "review-event"
        )
          review.push(row);
        if (row.kind === "profile" && !(await tx.meta("profile")))
          await tx.setMeta("profile", row.id);
        inserted++;
      }
      for (const row of review) {
        signal?.throwIfAborted();
        if (row.kind === "review-item") {
          const source = await tx.get(row.sourceAttempt);
          if (
            source?.kind !== "attempt" ||
            !sameRevision(source.content, row.content) ||
            source.resultId !== row.sourceEvaluation
          )
            throw new Error("Invalid review source attempt");
        } else if (row.kind === "review-card") {
          for (const id of row.decks)
            if ((await tx.get(id))?.kind !== "review-deck")
              throw new Error("Missing card deck");
        } else {
          const item = await tx.get(row.item);
          if (
            !isReviewItem(item) ||
            !validReviewEvent(row) ||
            (row.outcome.kind === "self") !== (item.kind === "review-card")
          )
            throw new Error("Invalid review event");
          if (row.outcome.kind === "objective") {
            const source = await tx.get(row.outcome.attempt);
            const evaluation = await tx.get(row.outcome.evaluation);
            if (
              source?.kind !== "attempt" ||
              evaluation?.kind !== "evaluation" ||
              evaluation.attempt !== source.id ||
              source.review?.item !== row.item ||
              source.review.mode !== row.outcome.mode ||
              evaluation.result.status !== row.outcome.status
            )
              throw new Error("Invalid review evaluation reference");
          }
        }
      }
      if (importsAttempts) await tx.setMeta("review-backfill", null);
      for (const row of planning) {
        signal?.throwIfAborted();
        if (row.kind === "study-task" || row.kind === "plan-event") {
          const plan = await tx.get(row.plan);
          if (plan?.kind !== "study-plan")
            throw new Error("Missing study plan");
        } else {
          const exam = await tx.get(examId(row.sessionId));
          if (exam?.kind !== "exam-session" || exam.phase === "active")
            throw new Error("Missing assessment submission");
          if (row.kind === "attempt") {
            const item = exam.entries[row.ordinal];
            if (
              !item ||
              item.excluded ||
              !sameRevision(item.key, row.content) ||
              (item.policy &&
                row.result.policy &&
                !sameRevision(item.policy, row.result.policy)) ||
              !sameData(item.response, row.response) ||
              !sameData(item.replay, row.result.replay)
            )
              throw new Error("Invalid assessment attempt linkage");
          } else
            for (const id of row.attempts) {
              const attempt = await tx.get(id);
              if (
                attempt?.kind !== "attempt" ||
                attempt.sessionId !== exam.sessionId ||
                !attempt.assessment
              )
                throw new Error("Invalid report linkage");
            }
        }
      }
      return { inserted, skipped };
    });
    this.generation = id;
    return imported;
  }
}
export function showPosition(
  stored: RecordOf<"reading"> | undefined,
  current: ContentKey,
) {
  if (!stored || !sameRevision(stored.content, current)) return undefined;
  return {
    position: stored.position,
    scroll: stored.scroll,
    explanation: stored.explanation,
  };
}
export function progressPath(content: ContentKey, course?: ContentKey) {
  const path = (value: ContentKey) => identity(value).split(/[:@]/u)[1];
  if (content.id.startsWith("experiment:"))
    return "/laboratory/" + path(content) + "/" + content.revision + "/";
  if (content.id.startsWith("unit:") && course?.id.startsWith("course:"))
    return "/courses/" + path(course) + "/units/" + path(content) + "/";
  if (content.id.startsWith("concept:"))
    return "/concepts/" + path(content) + "/";
  if (content.id.startsWith("course:"))
    return "/courses/" + path(content) + "/textbook/";
}
