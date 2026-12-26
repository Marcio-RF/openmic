import { expect, test } from "vitest";
import { judgePrompt, normalizeLanguage } from "../src/language.ts";

test.each([
  ["Portuguese", "portuguese"],
  ["pt", "portuguese"],
  ["EN", "english"],
  [" english ", "english"],
  ["haitian creole", "haitian creole"],
])("normalizes %j to %j", (raw, expected) => {
  expect(normalizeLanguage(raw)).toBe(expected);
});

test.each([
  undefined,
  null,
  7,
  "",
  "a sentence, with | markup",
  "x".repeat(60),
])("does not accept %j as a language", (raw) => {
  expect(normalizeLanguage(raw)).toBeNull();
});

// Detected without a prompt, with Termos in another language, and with Termos
// in the detected one.
test.each([
  ["portuguese", "portuguese", "portuguese", "unchanged"],
  ["portuguese", "english", "portuguese", "other language only"],
  ["portuguese", "english", "english", "any prompt"],
  ["portuguese", "portuguese", "english", "own language only"],
  ["portuguese", "english", null, "changed without control"],
  ["portuguese", "portuguese", null, "unchanged"],
  ["portuguese", null, "portuguese", "unknown"],
] as const)("%s, then %s and %s: %s", (detected, other, own, expected) => {
  expect(judgePrompt(detected, other, own)).toBe(expected);
});
