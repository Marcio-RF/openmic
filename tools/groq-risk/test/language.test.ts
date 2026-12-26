import { expect, test } from "vitest";
import { compareDetection, normalizeLanguage } from "../src/language.ts";

test.each([
  ["Portuguese", "portuguese"],
  ["pt", "portuguese"],
  ["EN", "english"],
  [" english ", "english"],
  ["haitian creole", "haitian creole"],
])("normalizes %j to %j", (raw, expected) => {
  expect(normalizeLanguage(raw)).toBe(expected);
});

test.each([undefined, null, 7, "", "a sentence, with | markup", "x".repeat(60)])(
  "does not accept %j as a language",
  (raw) => {
    expect(normalizeLanguage(raw)).toBeNull();
  },
);

test.each([
  ["portuguese", "portuguese", "unchanged"],
  ["portuguese", "english", "changed"],
  [null, "english", "unknown"],
  ["portuguese", null, "unknown"],
] as const)("from %j to %j the detection is %s", (before, after, expected) => {
  expect(compareDetection(before, after)).toBe(expected);
});
