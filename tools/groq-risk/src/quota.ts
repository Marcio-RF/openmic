/** Groq's headers cover requests per day. None covers seconds of audio. */
export interface RateLimit {
  limit: number | null;
  remaining: number | null;
}

export function readRateLimit(headers: Headers): RateLimit {
  const read = (name: string) => {
    const value = headers.get(name);
    return value !== null && /^\d+$/.test(value) ? Number(value) : null;
  };
  return {
    limit: read("x-ratelimit-limit-requests"),
    remaining: read("x-ratelimit-remaining-requests"),
  };
}

export type QuotaVerdict = "separate" | "shared" | "unknown";

/** Requests to `whisper-large-v3` between the two to the turbo model. */
export const FALLBACK_PROBES = 4;

/**
 * Expects the readings of one turbo request, `FALLBACK_PROBES` on
 * `whisper-large-v3` and one more turbo request, in that order. With separate
 * quotas the turbo counter pays only for its own last request; with a shared
 * one it also pays for those in between. Groq gives requests back over time,
 * so either drop may be one short.
 */
export function judgeQuota(readings: readonly RateLimit[]): QuotaVerdict {
  const remaining = readings
    .map((reading) => reading.remaining)
    .filter((value) => value !== null);
  const [turboBefore, fallbackFirst] = remaining;
  const fallbackLast = remaining.at(-2);
  const turboAfter = remaining.at(-1);
  if (
    remaining.length !== FALLBACK_PROBES + 2 ||
    turboBefore === undefined ||
    fallbackFirst === undefined ||
    fallbackLast === undefined ||
    turboAfter === undefined
  ) {
    return "unknown";
  }

  // If v3's own counter does not move, the headers prove nothing.
  if (fallbackFirst - fallbackLast < FALLBACK_PROBES - 2) return "unknown";

  const turboDrop = turboBefore - turboAfter;
  if (turboDrop === 0 || turboDrop === 1) return "separate";
  if (turboDrop === FALLBACK_PROBES || turboDrop === FALLBACK_PROBES + 1) {
    return "shared";
  }
  return "unknown";
}
