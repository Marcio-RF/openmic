import { expect, test } from "vitest";
import { versionCode } from "../version-code.ts";

test.each([
  ["0.0.1", 1],
  ["0.1.0", 1_000],
  ["1.2.3", 1_002_003],
  ["2099.999.999", 2_099_999_999],
])("%s has the versionCode %d", (version, code) => {
  expect(versionCode(version)).toBe(code);
});

test("a higher version always has a higher versionCode", () => {
  const inOrder = [
    "0.0.1",
    "0.0.9",
    "0.0.10",
    "0.0.999",
    "0.1.0",
    "0.9.999",
    "0.10.0",
    "0.999.999",
    "1.0.0",
    "1.0.1",
    "2.0.0",
    "10.0.0",
    "2099.999.999",
  ].map(versionCode);
  expect(inOrder).toEqual([...new Set(inOrder)].sort((a, b) => a - b));
});

test.each(["0.0.1000", "0.1000.0", "2100.0.0", "0.0.0"])(
  "%s has no versionCode, because it would not grow or fit",
  (version) => {
    expect(() => versionCode(version)).toThrow("no versionCode");
  },
);

test.each(["v0.1.0", "0.1", "0.1.0-beta.1", "01.0.0", "0.1.0\n", ""])(
  "%j is not a version",
  (version) => {
    expect(() => versionCode(version)).toThrow("is not a version");
  },
);
