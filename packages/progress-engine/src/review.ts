import {
  initialSchedule,
  nextSchedule,
  objectiveRating,
  type Rating,
} from "../../review-engine/src/scheduler.ts";
import {
  rows,
  stamp,
  sameRevision,
  type RecordOf,
  type ReviewItem,
  type Row,
  type Context,
} from "./model.ts";
import {
  Conflict,
  type OrderKey,
  type Store,
  type Transaction,
} from "./store.ts";

type Attempt = RecordOf<"attempt">;
type Item = RecordOf<"review-item">;
type Card = RecordOf<"review-card">;
type Deck = RecordOf<"review-deck">;
type Settings = RecordOf<"review-settings">;
type Event = RecordOf<"review-event">;
type Write = <T>(work: (tx: Transaction) => Promise<T>) => Promise<T>;
export const reviewRef = (id: string) => "review-link=" + id;
export const mistakeId = (attempt: string) => "rv:" + attempt;
export const isReviewItem = (row: Row | undefined): row is ReviewItem =>
  row?.kind === "review-item" || row?.kind === "review-card";

export function mistakeReason(attempt: Attempt): Item["reason"] {
  switch (attempt.result.status) {
    case "INCORRECT":
      return "wrong";
    case "PARTIALLY_CORRECT":
      return "partial";
    case "CORRECT":
      if (attempt.explanationViewed) return "revealed";
      if (attempt.hint || attempt.result.assisted) return "assisted";
      if (attempt.result.misconceptionTags?.length) return "misconception";
  }
  return "resolved";
}

export async function projectMistake(
  tx: Transaction,
  attempt: Attempt,
  at = attempt.at,
  manual = false,
) {
  if (attempt.review && attempt.review.mode !== "related" && !manual) return;
  const reason = mistakeReason(attempt);
  const id = mistakeId(attempt.id);
  if (reason === "resolved" && !manual && attempt.revision === 1) return;
  const current = await tx.get(id);
  const old = current?.kind === "review-item" ? current : undefined;
  const pinned = manual || old?.manual || false;
  const nextReason = reason === "resolved" && pinned ? "manual" : reason;
  if (
    (!old && reason === "resolved" && !manual) ||
    (old?.sourceEvaluation === attempt.resultId && old.manual === pinned) ||
    (await tx.get("t:" + id))
  )
    return old;
  const reopen = old?.reason === "resolved" && nextReason !== "resolved";
  const row = rows.parse({
    ...old,
    ...stamp(
      attempt.context,
      Math.max(at, old?.at ?? 0),
      attempt.zone,
      (old?.revision ?? 0) + 1,
    ),
    kind: "review-item",
    id,
    content: attempt.content,
    sourceAttempt: attempt.id,
    sourceEvaluation: attempt.resultId,
    reason: nextReason,
    manual: pinned,
    control: old?.control ?? "active",
    important: old?.important ?? false,
    schedule: !old || reopen ? initialSchedule(at) : old.schedule,
    created: old?.created ?? at,
  }) as Item;
  await tx.put(row);
  return row;
}

function eventRating(outcome: Event["outcome"]) {
  return outcome.kind === "self"
    ? outcome.rating
    : objectiveRating(outcome.status, outcome.assisted);
}

export function validReviewEvent(event: Event) {
  try {
    const rating = eventRating(event.outcome);
    if (!rating) return false;
    const next = nextSchedule(event.previous, rating, event.at);
    return Object.entries(next).every(
      ([key, value]) => value === event.resulting[key as keyof typeof next],
    );
  } catch {
    return false;
  }
}

async function persistOutcome(
  tx: Transaction,
  item: ReviewItem,
  id: string,
  sessionId: string,
  at: number,
  outcome: Event["outcome"],
) {
  const rating = eventRating(outcome);
  if (!rating) return;
  const resulting = nextSchedule(item.schedule, rating, at);
  const event = rows.parse({
    ...stamp(item.context, at, item.zone),
    id,
    sessionId,
    kind: "review-event",
    item: item.id,
    content: item.content,
    outcome,
    previous: item.schedule,
    resulting,
  }) as Event;
  const updated = rows.parse({
    ...item,
    ...stamp(item.context, at, item.zone, item.revision + 1),
    schedule: resulting,
  }) as ReviewItem;
  await tx.put(event);
  await tx.put(updated);
  return updated;
}

function sameRegion(left: Context, right: Context) {
  return (
    (["country", "subdivision", "year"] as const).every(
      (key) => left[key] === right[key],
    ) &&
    (["curriculum", "exam"] as const).every((key) =>
      left[key] || right[key]
        ? Boolean(
            left[key] && right[key] && sameRevision(left[key], right[key]),
          )
        : true,
    )
  );
}
export { sameRegion };

export async function rebuildObjectiveSchedule(
  tx: Transaction,
  item: Item,
  changedAt: number,
) {
  let after: OrderKey | undefined;
  let schedule = initialSchedule(item.resetAt ?? item.created);
  do {
    const page = await tx.query({
      kind: "review-event",
      scope: reviewRef(item.id),
      limit: 500,
      ascending: true,
      after,
    });
    for (const event of page.records) {
      if (
        event.kind !== "review-event" ||
        event.outcome.kind !== "objective" ||
        event.at < (item.resetAt ?? item.created)
      )
        continue;
      const attempt = await tx.get(event.outcome.attempt);
      if (
        attempt?.kind !== "attempt" ||
        !sameRegion(item.context, attempt.context)
      )
        continue;
      const rating = objectiveRating(
        attempt.result.status,
        attempt.result.assisted || attempt.hint || attempt.explanationViewed,
      );
      if (rating) schedule = nextSchedule(schedule, rating, event.at);
    }
    after = page.next;
  } while (after);
  await tx.put(
    rows.parse({
      ...item,
      ...stamp(
        item.context,
        Math.max(changedAt, item.at),
        item.zone,
        item.revision + 1,
      ),
      schedule,
    }),
  );
}

export async function recordObjective(
  tx: Transaction,
  attempt: Attempt,
  at: number,
) {
  const target = attempt.review;
  if (target && attempt.revision > 1) {
    const item = await tx.get(target.item);
    const existing = await tx.query({
      kind: "review-event",
      scope: reviewRef(attempt.id),
      limit: 1,
    });
    if (item?.kind === "review-item" && existing.records.length)
      await rebuildObjectiveSchedule(tx, item, at);
    return;
  }
  if (
    !target ||
    !objectiveRating(
      attempt.result.status,
      attempt.hint || attempt.explanationViewed || attempt.result.assisted,
    )
  )
    return;
  const item = await tx.get(target.item);
  if (
    item?.kind !== "review-item" ||
    item.control !== "active" ||
    (item.reason === "resolved" && !item.manual) ||
    at < item.at ||
    !sameRegion(item.context, attempt.context)
  )
    return;
  const original = await tx.get(item.sourceAttempt);
  if (original?.kind !== "attempt") return;
  const before = original.result.replay,
    after = attempt.result.replay;
  if (
    target.mode === "same" &&
    (!sameRevision(original.content, attempt.content) ||
      before?.instanceId !== after?.instanceId)
  )
    return;
  if (
    target.mode === "variant" &&
    (!before ||
      !after ||
      !sameRevision(before.rule, after.rule) ||
      before.instanceId === after.instanceId)
  )
    return;
  if (
    target.mode === "related" &&
    (after || original.content.id === attempt.content.id)
  )
    return;
  await persistOutcome(tx, item, crypto.randomUUID(), attempt.sessionId, at, {
    kind: "objective",
    attempt: attempt.id,
    evaluation: attempt.resultId,
    mode: target.mode,
    status: attempt.result.status,
    assisted:
      attempt.hint || attempt.explanationViewed || attempt.result.assisted,
  });
}

export function reviewRecords(store: Store, write: Write) {
  async function validateRevision(
    tx: Transaction,
    id: string,
    expected: number,
  ) {
    const row = await tx.get(id);
    if ((row?.revision ?? 0) !== expected || (await tx.get("t:" + id)))
      throw new Conflict("Another tab changed this review record");
    return row;
  }
  return {
    backfill(limit = 256) {
      return write(async (tx) => {
        const position = await tx.meta<OrderKey | "done" | null>(
          "review-backfill",
        );
        if (position === "done") return false;
        const page = await tx.query({
          kind: "attempt",
          after: position ?? undefined,
          limit,
          ascending: true,
        });
        for (const row of page.records)
          if (row.kind === "attempt") await projectMistake(tx, row);
        await tx.setMeta("review-backfill", page.next ?? "done");
        return Boolean(page.next);
      });
    },
    count(
      through: number,
      scope?: string,
      kind?: "review-card" | "review-item",
      after?: number,
    ) {
      return store.transaction(false, (tx) =>
        tx.countDue(through, scope, kind, after),
      );
    },
    completed(from?: string, to?: string, outcome?: "self" | "objective") {
      return store.transaction(false, (tx) =>
        tx.countReviewEvents(from, to, outcome),
      );
    },
    manual(attemptId: string) {
      return write(async (tx) => {
        const attempt = await tx.get(attemptId);
        if (attempt?.kind !== "attempt")
          throw new Conflict("Original attempt is unavailable");
        return projectMistake(tx, attempt, Date.now(), true);
      });
    },
    card(
      input: Pick<
        Card,
        | "front"
        | "back"
        | "form"
        | "decks"
        | "locale"
        | "tags"
        | "context"
        | "content"
        | "linked"
      >,
      id: string = crypto.randomUUID(),
      expected = 0,
      at = Date.now(),
      reverse = false,
    ) {
      return write(async (tx) => {
        const old = await validateRevision(tx, id, expected);
        if (old && old.kind !== "review-card")
          throw new Conflict("Invalid card key");
        if (input.linked && !old) {
          const source = await tx.get(input.linked);
          if (source?.kind !== "note" && source?.kind !== "bookmark")
            throw new Conflict("The source note or bookmark changed");
        }
        for (const deck of input.decks)
          if ((await tx.get(deck))?.kind !== "review-deck")
            throw new Conflict("The deck changed");
        const row = rows.parse({
          ...old,
          ...stamp(
            input.context,
            Math.max(at, old?.at ?? 0),
            old?.zone,
            expected + 1,
          ),
          ...input,
          id,
          kind: "review-card",
          important: old?.important ?? false,
          control: old?.control ?? "active",
          schedule: old?.schedule ?? initialSchedule(at),
          created: old?.created ?? at,
        }) as Card;
        await tx.put(row);
        if (reverse && !old)
          await tx.put(
            rows.parse({
              ...row,
              id: crypto.randomUUID(),
              front: row.back,
              back: row.front,
              form: "recall",
            }),
          );
        return row;
      });
    },
    deck(
      input: Pick<Deck, "title" | "category" | "context">,
      id: string = crypto.randomUUID(),
      expected = 0,
    ) {
      return write(async (tx) => {
        const old = await validateRevision(tx, id, expected);
        if (old && old.kind !== "review-deck")
          throw new Conflict("Invalid deck key");
        const row = rows.parse({
          ...stamp(input.context, Date.now(), old?.zone, expected + 1),
          ...input,
          id,
          kind: "review-deck",
        }) as Deck;
        await tx.put(row);
        return row;
      });
    },
    settings(
      input: Pick<
        Settings,
        | "problems"
        | "newCards"
        | "minutes"
        | "include"
        | "worldwide"
        | "random"
        | "context"
      >,
      expected: number,
    ) {
      return write(async (tx) => {
        await validateRevision(tx, "review-settings", expected);
        const row = rows.parse({
          ...stamp(input.context, Date.now(), undefined, expected + 1),
          ...input,
          id: "review-settings",
          kind: "review-settings",
        }) as Settings;
        await tx.put(row);
        return row;
      });
    },
    adjust(
      id: string,
      expected: number,
      options: {
        control?: ReviewItem["control"];
        important?: boolean;
        dueAt?: number;
        reset?: boolean;
        personalReason?: string;
        memo?: string;
      },
      at = Date.now(),
    ) {
      return write(async (tx) => {
        const old = await validateRevision(tx, id, expected);
        if (!isReviewItem(old) || at < old.at)
          throw new Conflict("Review time or item changed");
        const row = rows.parse({
          ...old,
          ...stamp(old.context, at, old.zone, expected + 1),
          control: options.control ?? old.control,
          important: options.important ?? old.important,
          resetAt: options.reset ? at : old.resetAt,
          schedule: options.reset
            ? initialSchedule(at)
            : {
                ...old.schedule,
                dueAt: options.dueAt ?? old.schedule.dueAt,
              },
          ...(old.kind === "review-item"
            ? {
                personalReason: options.personalReason ?? old.personalReason,
                memo: options.memo ?? old.memo,
              }
            : {}),
        }) as ReviewItem;
        await tx.put(row);
        return row;
      });
    },
    startRun(cards: string[], selection: string, minutes: number) {
      return write(async (tx) => {
        const old = await tx.get("review-run");
        const row = rows.parse({
          ...stamp({}, Date.now(), undefined, (old?.revision ?? 0) + 1),
          kind: "review-run",
          id: "review-run",
          sessionId: crypto.randomUUID(),
          cards,
          position: 0,
          active: true,
          selection,
          minutes,
        }) as RecordOf<"review-run">;
        await tx.put(row);
        return row;
      });
    },
    advanceRun(sessionId: string, position: number, close = false) {
      return write(async (tx) => {
        const old = await tx.get("review-run");
        if (
          old?.kind !== "review-run" ||
          old.sessionId !== sessionId ||
          !old.active ||
          old.position !== position
        )
          throw new Conflict("Another tab advanced the review session");
        const next = close ? old.position : old.position + 1;
        await tx.put({
          ...old,
          position: next,
          active: !close && next < old.cards.length,
          revision: old.revision + 1,
        });
      });
    },
    resetDeck(deckId: string, expected: number, at = Date.now()) {
      return write(async (tx) => {
        const deck = await validateRevision(tx, deckId, expected);
        if (deck?.kind !== "review-deck")
          throw new Conflict("The deck changed");
        let after: OrderKey | undefined;
        do {
          const batch = await tx.query({
            kind: "review-card",
            scope: reviewRef(deckId),
            limit: 500,
            after,
            ascending: true,
            filter: (row) => row.kind === "review-card" && row.resetAt !== at,
          });
          for (const card of batch.records) {
            if (card.kind !== "review-card") continue;
            if (card.at > at) throw new Conflict("A card changed during reset");
            await tx.put({
              ...card,
              ...stamp(card.context, at, card.zone, card.revision + 1),
              schedule: initialSchedule(at),
              resetAt: at,
            });
          }
          after = batch.next;
        } while (after);
      });
    },
    rate(options: {
      id: string;
      expected: number;
      eventId: string;
      sessionId: string;
      rating: Rating;
      at?: number;
      position?: number;
    }) {
      return write(async (tx) => {
        const {
          id,
          expected,
          eventId,
          sessionId,
          rating,
          at = Date.now(),
        } = options;
        const duplicate = await tx.get(eventId);
        if (duplicate) {
          if (
            duplicate.kind === "review-event" &&
            duplicate.item === id &&
            duplicate.sessionId === sessionId &&
            duplicate.at === at &&
            duplicate.outcome.kind === "self" &&
            duplicate.outcome.rating === rating
          )
            return (await tx.get(id)) as ReviewItem;
          throw new Conflict("Review event ID is already in use");
        }
        if (await tx.get("t:" + eventId))
          throw new Conflict("The review event was removed");
        const item = await validateRevision(tx, id, expected);
        if (
          item?.kind !== "review-card" ||
          item.control !== "active" ||
          at < item.at ||
          at > Date.now() + 300_000
        )
          throw new Conflict("Review time or card changed");
        if (options.position !== undefined) {
          const run = await tx.get("review-run");
          if (
            run?.kind !== "review-run" ||
            !run.active ||
            run.sessionId !== sessionId ||
            run.position !== options.position ||
            run.cards[run.position] !== id
          )
            throw new Conflict("Another tab advanced the review session");
          const next = run.position + 1;
          await tx.put({
            ...run,
            position: next,
            active: next < run.cards.length,
            revision: run.revision + 1,
          });
        }
        return persistOutcome(tx, item, eventId, sessionId, at, {
          kind: "self",
          rating,
        });
      });
    },
  };
}
