export const ratings = ["again", "hard", "good", "easy"] as const;
export type Rating = (typeof ratings)[number];

const minute = 60_000;
export const intervals = [
  10, 1440, 4320, 10_080, 20_160, 43_200, 86_400, 172_800, 345_600,
] as const;
export const schedulerId = "interval-ladder";
export const schedulerVersion = 1;
export const parametersVersion = 1;

export type Schedule = {
  schedulerId: typeof schedulerId;
  schedulerVersion: typeof schedulerVersion;
  parametersVersion: typeof parametersVersion;
  state: "new" | "learning" | "relearning" | "scheduled";
  dueAt: number;
  lastReviewedAt?: number;
  interval: number;
  step: number;
  reviewCount: number;
  lapseCount: number;
};

export function initialSchedule(at: number): Schedule {
  return {
    schedulerId,
    schedulerVersion,
    parametersVersion,
    state: "new",
    dueAt: at,
    interval: 0,
    step: 0,
    reviewCount: 0,
    lapseCount: 0,
  };
}

export function nextSchedule(
  previous: Schedule,
  rating: Rating,
  at: number,
): Schedule {
  if (
    previous.schedulerId !== schedulerId ||
    previous.schedulerVersion !== schedulerVersion ||
    previous.parametersVersion !== parametersVersion ||
    !Number.isSafeInteger(at) ||
    at < (previous.lastReviewedAt ?? 0)
  )
    throw new RangeError("Review time or schedule version is unavailable");
  const step =
    rating === "again"
      ? 0
      : Math.min(
          intervals.length - 1,
          Math.max(1, previous.step) +
            (rating === "easy"
              ? 2
              : rating === "good" && previous.reviewCount > 0
                ? 1
                : 0),
        );
  const interval = intervals[step]! * minute;
  return {
    ...previous,
    step,
    interval,
    dueAt: at + interval,
    lastReviewedAt: at,
    reviewCount: previous.reviewCount + 1,
    lapseCount:
      previous.lapseCount +
      Number(rating === "again" && previous.reviewCount > 0),
    state:
      rating === "again"
        ? previous.reviewCount
          ? "relearning"
          : "learning"
        : "scheduled",
  };
}

export const objectiveRating = (
  status: string,
  assisted: boolean,
): Rating | undefined => {
  if (status === "INCORRECT") return "again";
  if (status === "PARTIALLY_CORRECT" || (status === "CORRECT" && assisted))
    return "hard";
  if (status === "CORRECT") return "good";
  return undefined;
};
