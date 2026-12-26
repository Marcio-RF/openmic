import { expect, test } from "vitest";
import { judgeQuota, latestHeaders, readRateLimit } from "../src/quota.ts";

const readings = (...remaining: (number | null)[]) =>
  remaining.map((value) => ({ limit: 2000, remaining: value, headers: {} }));

test("reads the daily request limit from the headers", () => {
  const headers = new Headers({
    "x-ratelimit-limit-requests": "2000",
    "x-ratelimit-remaining-requests": "1987",
  });
  expect(readRateLimit(headers)).toMatchObject({
    limit: 2000,
    remaining: 1987,
  });
});

test("a missing or malformed header is null, not zero", () => {
  const headers = new Headers({ "x-ratelimit-limit-requests": "many" });
  expect(readRateLimit(headers)).toMatchObject({
    limit: null,
    remaining: null,
  });
});

test("keeps every rate-limit header, but only numbers and durations as values", () => {
  const headers = new Headers({
    "x-ratelimit-limit-audio-seconds": "7200",
    "x-ratelimit-reset-requests": "2m59.56s",
    "x-ratelimit-reset-tokens": "7.66ms",
    "x-ratelimit-scope": "org_01xyz",
    "x-request-id": "123",
  });
  expect(readRateLimit(headers).headers).toEqual({
    "x-ratelimit-limit-audio-seconds": "7200",
    "x-ratelimit-reset-requests": "2m59.56s",
    "x-ratelimit-reset-tokens": "7.66ms",
    "x-ratelimit-scope": "(not a number)",
  });
});

test("gives each model the last value of every header it sent", () => {
  const reading = (model: string, headers: Record<string, string>) => ({
    model,
    limit: null,
    remaining: null,
    headers,
  });
  expect(
    latestHeaders([
      reading("a", { x: "3", y: "1" }),
      reading("b", { x: "9" }),
      reading("a", { x: "2" }),
      reading("c", {}),
    ]),
  ).toEqual(
    new Map([
      ["a", { x: "2", y: "1" }],
      ["b", { x: "9" }],
      ["c", {}],
    ]),
  );
});

// One turbo request, four on v3, one more on turbo.
test.each([
  [
    "turbo only paid for its own",
    [1990, 1999, 1998, 1997, 1996, 1989],
    "separate",
  ],
  [
    "one request was given back meanwhile",
    [1990, 1999, 1998, 1997, 1996, 1990],
    "separate",
  ],
  [
    "turbo also paid for the v3 ones",
    [1990, 1989, 1988, 1987, 1986, 1985],
    "shared",
  ],
  [
    "shared, with one given back",
    [1990, 1989, 1988, 1987, 1987, 1986],
    "shared",
  ],
  [
    "turbo dropped by an amount neither explains",
    [1990, 1999, 1998, 1997, 1996, 1987],
    "unknown",
  ],
  ["the counters never move", [2000, 2000, 2000, 2000, 2000, 2000], "unknown"],
  ["a header is missing", [1990, 1999, null, 1997, 1996, 1989], "unknown"],
  ["the probe was cut short", [1990, 1999], "unknown"],
] as const)("%s", (_, remaining, expected) => {
  expect(judgeQuota(readings(...remaining))).toBe(expected);
});
