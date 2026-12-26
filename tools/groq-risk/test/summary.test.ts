import { expect, test } from "vitest";
import type { Report } from "../src/run.ts";
import { formatSummary } from "../src/summary.ts";

const ok = (language: string | null) => ({
  type: "ok" as const,
  language,
  text: "private speech",
});

const report: Report = {
  requests: 14,
  detections: [
    {
      audio: 1,
      spoken: ["portuguese"],
      model: "whisper-large-v3-turbo",
      withoutPrompt: ok("portuguese"),
      promptLanguage: "english",
      withPrompt: ok("english"),
      change: "changed",
    },
    {
      audio: 2,
      spoken: ["portuguese", "english"],
      model: "whisper-large-v3-turbo",
      withoutPrompt: ok("english"),
      promptLanguage: "portuguese",
      withPrompt: ok("english"),
      change: "unchanged",
    },
    {
      audio: 3,
      spoken: [],
      model: "whisper-large-v3",
      withoutPrompt: { type: "failed", reason: "HTTP 404 model_not_found" },
      promptLanguage: null,
      withPrompt: null,
      change: "unknown",
    },
  ],
  quota: {
    verdict: "separate",
    readings: [
      { model: "whisper-large-v3-turbo", limit: 2000, remaining: 1999 },
      { model: "whisper-large-v3", limit: 2000, remaining: null },
    ],
  },
};

test("shows each audio, what was detected and whether the prompt changed it", () => {
  const summary = formatSummary(report);
  expect(summary).toContain(
    "| 1 | portuguese | `whisper-large-v3-turbo` | portuguese | english | english | **changed** |",
  );
  expect(summary).toContain(
    "| 3 | not declared | `whisper-large-v3` | failed: HTTP 404 model_not_found | - | - | unknown |",
  );
});

test("answers each question of the ticket in one line", () => {
  const summary = formatSummary(report);
  expect(summary).toContain("Groq returned a language in 2 of 2 successful");
  expect(summary).toContain("matched the spoken language in 1 of 1");
  expect(summary).toContain("changed the detection in 1 of 2");
  expect(summary).toContain(
    "audio 2 (portuguese + english), `whisper-large-v3-turbo`: english",
  );
  expect(summary).toContain("**separate**");
  expect(summary).toContain("1999/2000");
});

test("says so when no audio was declared as mixed", () => {
  const summary = formatSummary({
    ...report,
    detections: report.detections.filter(({ audio }) => audio !== 2),
  });
  expect(summary).toContain("no audio was declared as mixed");
});

test("never includes transcribed text", () => {
  expect(formatSummary(report)).not.toContain("private speech");
});
