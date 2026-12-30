import { expect, test } from "vitest";
import { mostTokens, thatFitInPrompt } from "../src/prompt";

// The real numbers come from `multilingual.tiktoken` of openai/whisper.
test.each([
  { text: ", Kaelith", real: 4, most: 7 },
  { text: ", Conceição", real: 4, most: 11 },
  { text: ", D'Ávila-Nóbrega", real: 11, most: 16 },
  { text: ", GPT-4o 2025", real: 7, most: 12 },
  { text: ", Шевченко", real: 5, most: 18 },
  { text: ", 渋谷区役所", real: 11, most: 17 },
  { text: ", 😀", real: 3, most: 6 },
  // No two of these letters are a token together, so the ceiling is exact.
  { text: ", xqzjkvwq", real: 9, most: 9 },
])("$text is $real tokens, and counts as $most", ({ text, real, most }) => {
  expect(mostTokens(text)).toBe(most);
  expect(most).toBeGreaterThanOrEqual(real);
});

test("the prompt is cut before its limit, whatever the script", () => {
  const cut = (spelling: string) =>
    thatFitInPrompt(Array<string>(300).fill(spelling)).length;
  // Each one counts as in the table, and all of them stay under 224.
  expect(cut("Kaelith")).toBe(31);
  expect(cut("Шевченко")).toBe(12);
  expect(cut("渋谷区役所")).toBe(12);
  expect(cut("xqzjkvwq")).toBe(24);
});

test("one that does not fit gives its place to those after it", () => {
  const tooLong = "Kaelith ".repeat(50).trim();
  expect(thatFitInPrompt(["OpenMic", tooLong, "Vortana"])).toEqual([
    "OpenMic",
    "Vortana",
  ]);
});
