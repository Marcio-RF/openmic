import type { ClockPort } from "./ports";

export const HOUR_MS = 60 * 60_000;
export const DAY_MS = 24 * HOUR_MS;

/** Whether a stored value fits `hasPassed`. */
export function isTimeOrNull(value: unknown): value is number | null {
  return value === null || typeof value === "number";
}

/**
 * Whether the interval is over since a time that was stored, null for never.
 * A time in the future is of a clock that was wrong, and does not count.
 */
export function hasPassed(
  intervalMs: number,
  since: number | null,
  clock: ClockPort,
): boolean {
  if (since === null) return true;
  const elapsedMs = clock.now() - since;
  return elapsedMs < 0 || elapsedMs >= intervalMs;
}
