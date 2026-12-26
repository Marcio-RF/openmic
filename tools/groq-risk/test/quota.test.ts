import { expect, test } from "vitest";
import { judgeQuota, readRateLimit } from "../src/quota.ts";

const readings = (...remaining: (number | null)[]) =>
  remaining.map((value) => ({ limit: 2000, remaining: value }));

test("reads the daily request limit from the headers", () => {
  const headers = new Headers({
    "x-ratelimit-limit-requests": "2000",
    "x-ratelimit-remaining-requests": "1987",
  });
  expect(readRateLimit(headers)).toEqual({ limit: 2000, remaining: 1987 });
});

test("a missing or malformed header is null, not zero", () => {
  const headers = new Headers({ "x-ratelimit-limit-requests": "many" });
  expect(readRateLimit(headers)).toEqual({ limit: null, remaining: null });
});

// One turbo request, four on v3, one more on turbo.
test.each([
  ["turbo only paid for its own", [1990, 1999, 1998, 1997, 1996, 1989], "separate"],
  ["one request was given back meanwhile", [1990, 1999, 1998, 1997, 1996, 1990], "separate"],
  ["turbo also paid for the v3 ones", [1990, 1989, 1988, 1987, 1986, 1985], "shared"],
  ["shared, with one given back", [1990, 1989, 1988, 1987, 1987, 1986], "shared"],
  ["turbo dropped by an amount neither explains", [1990, 1999, 1998, 1997, 1996, 1987], "unknown"],
  ["the counters never move", [2000, 2000, 2000, 2000, 2000, 2000], "unknown"],
  ["a header is missing", [1990, 1999, null, 1997, 1996, 1989], "unknown"],
  ["the probe was cut short", [1990, 1999], "unknown"],
] as const)("%s", (_, remaining, expected) => {
  expect(judgeQuota(readings(...remaining))).toBe(expected);
});
