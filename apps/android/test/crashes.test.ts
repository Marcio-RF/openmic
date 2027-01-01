import { expect, test } from "vitest";
import { isNoResponse, newCrashes } from "../scripts/crashes.ts";

const APP = "io.github.marciorf.openmic.dev";
const crash = (time: string, process: string) =>
  `12-30 ${time}   698  2497 I am_crash: [3121,0,${process},551042630,java.lang.IllegalStateException,invented,SettingsActivity.kt,41,0]`;
const anr = (process: string) =>
  `12-30 10:25:41.773   698  2497 I am_anr  : [0,3121,${process},551042630,Input dispatching timed out]`;
const log = (...lines: string[]) =>
  ["--------- beginning of events", ...lines, ""].join("\r\n");

test("a crash of the app in this run counts", () => {
  const line = crash("10:00:02.000", APP);
  expect(newCrashes(log(), log(line), APP)).toEqual([line]);
});

test("the app not responding counts", () => {
  expect(newCrashes(log(), log(anr(APP)), APP)).toEqual([anr(APP)]);
});

test("only the line of an app that does not respond is one", () => {
  expect(isNoResponse(anr(APP))).toBe(true);
  expect(isNoResponse(crash("10:00:02.000", APP))).toBe(false);
});

test("a crash in another process of the app counts", () => {
  const line = crash("10:00:02.000", `${APP}:core`);
  expect(newCrashes(log(), log(line), APP)).toEqual([line]);
});

test("a crash from before this run does not count, and the same one again does", () => {
  const old = crash("09:00:00.000", APP);
  const now = crash("10:00:02.000", APP);
  expect(newCrashes(log(old), log(old), APP)).toEqual([]);
  expect(newCrashes(log(old), log(old, now), APP)).toEqual([now]);
});

test.each(["com.android.phone", "io.github.marciorf.openmic", `${APP}x`])(
  "a crash of %s does not count",
  (other) => {
    const lines = log(crash("10:00:02.000", other), anr(other));
    expect(newCrashes(log(), lines, APP)).toEqual([]);
  },
);
