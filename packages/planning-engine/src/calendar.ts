export const dayMs = 86_400_000;
export const horizonDays = 31;
export const policyVersion = 1;
export type Calendar = {
  start: string;
  target: string;
  weekday: number[];
  exceptions: { day: string; minutes: number }[];
  dailyMaximum: number;
  weeklyMaximum: number;
  rest: number;
  window: "any" | "morning" | "afternoon";
};
export type Candidate = {
  key: string;
  minutes: number;
  priority: number;
  dependencies: string[];
  available: boolean;
  earliest?: string;
};
export type Assigned = Candidate & {
  day: string;
  fixed: boolean;
  complete: boolean;
};
const value = (day: string) => Date.parse(day + "T00:00:00Z");
export const shift = (day: string, days: number) =>
  new Date(value(day) + days * dayMs).toISOString().slice(0, 10);
const week = (day: string) =>
  shift(day, -((new Date(value(day)).getUTCDay() + 6) % 7));

export function milestones(
  start: string,
  target: string,
  current: number,
  goal: number,
) {
  const days = Math.max(0, Math.floor((value(target) - value(start)) / dayMs));
  const steps = Math.max(1, Math.abs(goal - current));
  return Array.from({ length: steps }, (_, index) => ({
    level: current + Math.sign(goal - current) * (index + 1),
    day: shift(start, Math.floor((days * (index + 1)) / steps)),
  }));
}

export function schedule(
  calendar: Calendar,
  candidates: readonly Candidate[],
  existing: readonly Assigned[],
  anchor: string,
) {
  const from = anchor > calendar.start ? anchor : calendar.start;
  const through = shift(from, horizonDays - 1);
  const end = through < calendar.target ? through : calendar.target;
  const exceptions = new Map(
    calendar.exceptions.map(({ day, minutes }) => [day, minutes]),
  );
  const days = new Map<string, number>();
  const weeks = new Map<string, number>();
  const kept = existing.filter((item) => item.fixed || item.complete);
  const assigned = new Map(kept.map((item) => [item.key, item]));
  const blocked = new Set<string>();
  const overload = new Set<string>();
  const cap = (day: string) =>
    Math.max(
      0,
      Math.min(
        calendar.dailyMaximum,
        exceptions.get(day) ??
          calendar.weekday[new Date(value(day)).getUTCDay()] ??
          0,
      ) - calendar.rest,
    );
  const reserve = (day: string, minutes: number) => {
    const w = week(day);
    days.set(day, (days.get(day) ?? 0) + minutes);
    weeks.set(w, (weeks.get(w) ?? 0) + minutes);
    if (days.get(day)! > cap(day) || weeks.get(w)! > calendar.weeklyMaximum)
      overload.add(day);
  };
  for (const item of kept) reserve(item.day, item.minutes);
  const remaining = [
    ...new Map(candidates.map((item) => [item.key, item])).values(),
  ]
    .filter((item) => !assigned.has(item.key))
    .sort(
      (left, right) =>
        right.priority - left.priority ||
        left.key.localeCompare(right.key, "en"),
    );
  // Deferred prerequisites are retried once a predecessor obtains an actual slot.
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of remaining) {
      if (assigned.has(item.key) || blocked.has(item.key)) continue;
      if (!item.available) {
        blocked.add(item.key);
        continue;
      }
      if (item.dependencies.some((key) => !assigned.has(key))) continue;
      const earliest = [
        from,
        item.earliest ?? from,
        ...item.dependencies.map((key) => assigned.get(key)!.day),
      ].reduce((a, b) => (a > b ? a : b));
      let date = earliest;
      for (; date <= end; date = shift(date, 1)) {
        if (
          item.minutes + (days.get(date) ?? 0) > cap(date) ||
          item.minutes + (weeks.get(week(date)) ?? 0) > calendar.weeklyMaximum
        )
          continue;
        assigned.set(item.key, {
          ...item,
          day: date,
          fixed: false,
          complete: false,
        });
        reserve(date, item.minutes);
        changed = true;
        break;
      }
      if (date > end) blocked.add(item.key);
    }
  }
  return {
    tasks: [...assigned.values()].sort((a, b) => a.day.localeCompare(b.day)),
    unassigned: remaining
      .filter((item) => !assigned.has(item.key))
      .map(({ key, available }) => ({
        key,
        reason: available
          ? blocked.has(key)
            ? "capacity"
            : "prerequisite"
          : "availability",
      })),
    overload: [...overload].sort(),
    horizon: { from, end },
  };
}
