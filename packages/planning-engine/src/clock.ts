export type Clock = { at: number; elapsed: number; paused: boolean };
export const minuteMs = 60_000;
export function advance(clock: Clock, now: number, monotonic = 0): Clock {
  if (!Number.isFinite(now) || !Number.isFinite(monotonic))
    throw new Error("Invalid assessment clock");
  const at = Math.max(clock.at, now);
  const elapsed = clock.paused
    ? clock.elapsed
    : clock.elapsed + Math.max(0, now - clock.at, monotonic);
  return { at, elapsed, paused: clock.paused };
}
export function remaining(clock: Clock, duration: number) {
  return duration === 0 ? undefined : Math.max(0, duration - clock.elapsed);
}
