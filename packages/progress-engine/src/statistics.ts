import { localDay, type RecordOf } from "./model.ts";
import {
  addCounts,
  emptyCounts,
  isLearningDay,
  scanRows,
  type Progress,
} from "./progress.ts";
import type { Daily, Search } from "./store.ts";

export function dayShift(day: string, offset: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
export function dateRange(
  period: string,
  today: string,
  from?: string,
  to?: string,
) {
  switch (period) {
    case "today":
      return { from: today, to: today };
    case "recentWeek":
      return { from: dayShift(today, -6), to: today };
    case "week": {
      const weekday = (new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7;
      return { from: dayShift(today, -weekday), to: today };
    }
    case "recentMonth":
      return { from: dayShift(today, -29), to: today };
    case "month":
      return { from: today.slice(0, 7) + "-01", to: today };
    case "year":
      return { from: today.slice(0, 4) + "-01-01", to: today };
    case "range":
      if (
        !from ||
        !to ||
        !/^\d{4}-\d{2}-\d{2}$/u.test(from) ||
        !/^\d{4}-\d{2}-\d{2}$/u.test(to) ||
        from > to
      )
        throw new Error("Invalid date range");
      return { from, to };
    default:
      return { from: "0000-01-01", to: "9999-12-31" };
  }
}
export function streak(data: Daily[], today: string) {
  const days = [
    ...new Set(data.filter(isLearningDay).map(({ day }) => day)),
  ].sort();
  let longest = 0;
  let current = 0;
  let prior: string | undefined;
  for (const day of days) {
    current = prior && dayShift(prior, 1) === day ? current + 1 : 1;
    longest = Math.max(longest, current);
    prior = day;
  }
  return {
    days: days.length,
    longest,
    current:
      prior && (prior === today || prior === dayShift(today, -1)) ? current : 0,
  };
}
export function totals(data: Daily[]) {
  return data.reduce(
    (whole, day) => addCounts(whole, day.counts),
    emptyCounts(),
  );
}
export async function attemptDetails(progress: Progress, filter: Search) {
  return progress.store.transaction(false, async (tx) => {
    const independent = new Set<string>();
    const generated = new Set<string>();
    let best: number | undefined;
    for await (const row of scanRows(tx, { ...filter, kind: "attempt" }))
      if (row.kind === "attempt") {
        if (row.result.replay) generated.add(row.result.replay.instanceId);
        else independent.add(row.content.id);
        if (row.result.score && !row.result.assisted && !row.hint)
          best = Math.max(
            best ?? 0,
            row.result.score.earned / row.result.score.maximum,
          );
      }
    return { independent: independent.size, generated: generated.size, best };
  });
}
export async function goalProgress(
  progress: Progress,
  goal: RecordOf<"goal">,
  today: string,
) {
  const scope = goal.context.course
    ? "course=" + goal.context.course.id
    : goal.context.exam
      ? "exam=" + goal.context.exam.id
      : goal.context.discipline
        ? "discipline=" + goal.context.discipline
        : goal.context.level !== undefined
          ? "level=" + goal.context.level
          : "";
  const { from, to } =
    goal.period === "range"
      ? goal
      : dateRange(goal.period === "day" ? "today" : goal.period, today);
  const counts = totals(await progress.daily(scope, from, to));
  if (goal.metric === "course") {
    const newest = (await progress.query({ kind: "reading", scope, limit: 1 }))
      .records[0];
    const unitTotal = newest?.context.courseUnits;
    const value = unitTotal && counts.completed >= unitTotal ? 1 : 0;
    return { value, done: value >= goal.target };
  }
  const value =
    goal.metric === "custom"
      ? Number(goal.checked) * goal.target
      : goal.metric === "time"
        ? Math.floor(counts.milliseconds / 60_000)
        : goal.metric === "attempts" || goal.metric === "exam"
          ? counts.attempts
          : goal.metric === "discipline" || goal.metric === "level"
            ? Math.floor(counts.milliseconds / 60_000)
            : counts.completed;
  return { value, done: value >= goal.target };
}
/** Reading has an idle window. A discontinuous clock or suspended interval is discarded. */
export function activeInterval(
  previous: { mono: number; wall: number },
  now: { mono: number; wall: number },
  lastIntent: number,
  visible: boolean,
) {
  const delta = now.mono - previous.mono;
  const wall = now.wall - previous.wall;
  if (
    !visible ||
    delta <= 0 ||
    delta > 15_000 ||
    Math.abs(wall - delta) > 1000 ||
    now.mono - lastIntent > 75_000
  )
    return undefined;
  return { start: Math.floor(now.wall - delta), end: Math.floor(now.wall) };
}
export const todayIn = (zone: string) => localDay(Date.now(), zone);
