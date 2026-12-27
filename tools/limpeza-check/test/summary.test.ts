import { parseModels } from "@openmic/core";
import { expect, test } from "vitest";
import type { Case } from "../src/cases.ts";
import type { CaseReport, CaseResult, ModelRun } from "../src/run.ts";
import { formatSummary } from "../src/summary.ts";

const choice = { model: "whisper", parameters: {} };
const models = parseModels({
  transcription: { default: choice, reserve: choice },
  cleanup: {
    default: { ...choice, model: "first/model", prompt: "p" },
    reserve: { ...choice, model: "second/model", prompt: "p" },
  },
});

const textCase: Case = {
  id: "um-caso",
  category: "hesitation",
  language: "pt",
  critical: false,
  watch: "The hesitations go.",
  terms: [],
  source: { type: "text", text: "é isso" },
};

const cleaned = (text: string, latencyMs: number): ModelRun => ({
  limpeza: { type: "cleaned", text },
  latencyMs,
});

function ran(change: Partial<CaseResult & { type: "ran" }> = {}): CaseResult {
  return {
    type: "ran",
    input: "é isso",
    audioMs: null,
    default: cleaned("Isso.", 400),
    reserve: cleaned("É isso.", 600),
    ...change,
  };
}

const spoken = (audioMs: number, first: number | null, second = 900) =>
  ran({
    audioMs,
    default: { ...cleaned("Isso.", 0), latencyMs: first },
    reserve: cleaned("Isso.", second),
  });

const summary = (cases: (CaseReport | CaseResult)[], file = "models.v1.json") =>
  formatSummary(
    {
      models,
      requests: 7,
      cases: cases.map((each) =>
        "case" in each ? each : { case: textCase, result: each },
      ),
    },
    file,
  );

test("shows the input, the text and the time of each model, to be judged", () => {
  const text = summary([ran()], "other-models.json");

  expect(text).toContain("`other-models.json`");
  expect(text).toContain("7 requests");
  expect(text).toContain("`um-caso`");
  expect(text).toContain("The hesitations go.");
  expect(text).toContain("- Input: `é isso`");
  expect(text).toContain("- [ ] `first/model`, 400 ms: `Isso.`");
  expect(text).toContain("- [ ] `second/model`, 600 ms: `É isso.`");
});

test("p50 and p95 take only the audios of up to 30 s", () => {
  const audios = Array.from({ length: 10 }, (_, i) =>
    spoken(i === 0 ? 30_000 : 5_000, (i + 1) * 100),
  );
  const text = summary([...audios, spoken(30_001, 9_000), ran()]);

  expect(text).toContain("| `first/model` | 10 | 500 ms | 1000 ms | met |");
});

test("a p95 above 2 s does not meet the criterion, and exactly 2 s does", () => {
  const text = summary([spoken(5_000, 2_001, 2_000)]);

  expect(text).toContain(
    "| `first/model` | 1 | 2001 ms | 2001 ms | **not met** |",
  );
  expect(text).toContain("| `second/model` | 1 | 2000 ms | 2000 ms | met |");
});

test("without audios the latency is not measured, instead of met", () => {
  expect(summary([ran(), spoken(5_000, null)])).toContain(
    "| `second/model` | 1 |",
  );
  expect(summary([ran()])).toContain(
    "| `first/model` | 0 | - | - | not measured |",
  );
});

test("shows the criteria, with how many of the lenient cases may fail", () => {
  const critical = { case: { ...textCase, critical: true }, result: ran() };
  const text = summary([
    critical,
    critical,
    ...Array<CaseResult>(15).fill(ran()),
  ]);

  expect(text).toMatch(/question, request or number.*all 2 /);
  // 90% of 15 is 13.5.
  expect(text).toMatch(/90%.*at least 14 of 15 /);
  expect(text).toMatch(/p95.*2 s.*30 s/);
});

test("critical cases come first", () => {
  const text = summary([
    { case: { ...textCase, id: "leve" }, result: ran() },
    { case: { ...textCase, id: "grave", critical: true }, result: ran() },
  ]);
  expect(text.indexOf("`grave`")).toBeLessThan(text.indexOf("`leve`"));
});

test("shows what failed and what was skipped, which are not judged", () => {
  const text = summary([
    { case: { ...textCase, id: "sem-audio" }, result: { type: "skipped" } },
    {
      case: { ...textCase, id: "caiu" },
      result: { type: "failed", reason: "transcription: HTTP 503" },
    },
    ran({
      default: {
        limpeza: { type: "failed", reason: "timeout" },
        latencyMs: 3000,
      },
    }),
  ]);

  expect(text).toContain("1 of 3 cases");
  expect(text).toMatch(/Skipped, without audio:.*`sem-audio`/);
  expect(text).toMatch(/`caiu`.*transcription: HTTP 503/);
  expect(text).toContain(
    "`first/model`, 3000 ms: **no Limpeza (timeout)**, the app would insert the input",
  );
});

test("a text of a model cannot break the Markdown nor mention anybody", () => {
  const text = summary([
    ran({ input: "a\n\n# b", default: cleaned("oi `@fulano`", 1) }),
  ]);

  expect(text).toContain("- Input: `a`<br>`# b`");
  expect(text).toContain("`` oi `@fulano` ``");
});

test("says which Termos the core did not receive", () => {
  const text = summary([
    { case: { ...textCase, terms: ["Kaelith"] }, result: ran() },
  ]);
  expect(text).toMatch(/Termos: `Kaelith`/);
});
