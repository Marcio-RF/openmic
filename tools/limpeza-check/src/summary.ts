import type { Case } from "./cases.ts";
import {
  CHOICES,
  type CaseReport,
  type CaseResult,
  type Choice,
  type ModelRun,
  type Report,
} from "./run.ts";

const SHORT_SPEECH_MS = 30_000;
const LONGEST_P95_MS = 2_000;

type Ran = CaseResult & { type: "ran" };
interface RanCase {
  case: Case;
  result: Ran;
}

/** Markdown for a public pull request. It has the texts of the cases. */
export function formatSummary(report: Report, modelsFile: string): string {
  const { cases, models, requests } = report;
  const ran = cases.filter(
    (each): each is RanCase => each.result.type === "ran",
  );
  const critical = ran.filter((each) => each.case.critical);
  const others = ran.filter((each) => !each.case.critical);
  const nameOf = (choice: Choice) => code(models.cleanup[choice].model);

  return [
    "## Limpeza check",
    "",
    `Models and prompts of ${code(modelsFile)}: ${nameOf("default")} (default) and ${nameOf("reserve")} (reserve). ${String(ran.length)} of ${String(cases.length)} cases gave a text to judge, in ${String(requests)} requests.`,
    ...listNotRun(cases),
    "",
    "### Criteria",
    "",
    `- [ ] No change of meaning in a question, request or number: all ${String(critical.length)} critical cases, on each model.`,
    `- [ ] 90% of the others are faithful: at least ${String(Math.ceil(others.length * 0.9))} of ${String(others.length)} on each model.`,
    "- p95 of up to 2 s in speech of up to 30 s: in the table below.",
    "",
    "### Latency",
    "",
    "From the end of the speech to the text, in the cases with an audio of up to 30 s. It leaves out the waits for the rate limit and the runs that failed, other than by a timeout. The reserve counts the same transcription as the default. The criterion is only met when every one of these audios was measured. With few audios, the p95 is the slowest one.",
    "",
    "| Limpeza | Audios | p50 | p95 | Up to 2 s |",
    "|---|---|---|---|---|",
    ...CHOICES.map((choice) => latencyRow(nameOf(choice), cases, choice)),
    ...listUnknownLength(ran),
    "",
    "### To judge",
    "",
    "Check the box of a text that keeps the meaning, the tone and the words. The time of a case that starts from a text is of the Limpeza alone. Nothing here comes from a reserve that took the place of a model that failed.",
    ...section("Critical", critical),
    ...section("Others", others),
  ].join("\n");
}

function listNotRun(cases: CaseReport[]): string[] {
  const skipped = cases.filter(({ result }) => result.type === "skipped");
  const failed = cases.flatMap(({ case: { id }, result }) =>
    result.type === "failed" ? [`${code(id)} (${result.reason})`] : [],
  );
  return [
    ...(skipped.length === 0
      ? []
      : [
          "",
          `**Skipped, without audio:** ${skipped.map((each) => code(each.case.id)).join(", ")}.`,
        ]),
    ...(failed.length === 0 ? [] : ["", `**Failed:** ${failed.join(", ")}.`]),
  ];
}

function listUnknownLength(ran: RanCase[]): string[] {
  const unknown = ran.filter(
    ({ result: { audio } }) => audio !== null && audio.durationMs === null,
  );
  return unknown.length === 0
    ? []
    : [
        "",
        `**Left out of the latency, for their unknown length:** ${unknown.map((each) => code(each.case.id)).join(", ")}.`,
      ];
}

function latencyRow(name: string, cases: CaseReport[], choice: Choice): string {
  const short = cases
    .map(({ result }) => result)
    .filter((result) => isShortSpeech(result));
  const times = short
    .map((result) => (result.type === "ran" ? result[choice].latencyMs : null))
    .filter((ms) => ms !== null);
  const p95 = percentile(times, 95);
  const verdict =
    p95 === null
      ? "not measured"
      : times.length < short.length
        ? "**incomplete**"
        : p95 <= LONGEST_P95_MS
          ? "met"
          : "**not met**";
  const cells = [
    name,
    `${String(times.length)} of ${String(short.length)}`,
    showMs(percentile(times, 50)),
    showMs(p95),
    verdict,
  ];
  return `| ${cells.join(" | ")} |`;
}

function isShortSpeech(result: CaseResult): boolean {
  if (result.type === "skipped") return false;
  const durationMs =
    result.type === "ran"
      ? (result.audio?.durationMs ?? null)
      : result.durationMs;
  return durationMs !== null && durationMs <= SHORT_SPEECH_MS;
}

/** The nearest rank: always one of the values. */
function percentile(values: number[], percent: number): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil((percent * sorted.length) / 100) - 1] ?? null;
}

function section(title: string, cases: RanCase[]): string[] {
  if (cases.length === 0) return [];
  return [
    "",
    `#### ${title}`,
    ...cases.flatMap(({ case: { id, category, watch, terms }, result }) => [
      "",
      `**${code(id)}** (${category}${describeAudio(result.audio)}). ${watch}`,
      ...(terms.length === 0
        ? []
        : [
            "",
            `Termos: ${terms.map(code).join(", ")}. The core does not take the Dicionário yet, so the models did not see them.`,
          ]),
      "",
      `- Input${result.audio === null ? "" : `, by ${asked(result.audio)}`}: ${code(result.input)}`,
      ...CHOICES.map((choice) => `- [ ] ${describe(result[choice])}`),
    ]),
  ];
}

function describeAudio(audio: Ran["audio"]): string {
  if (audio === null) return "";
  return audio.durationMs === null
    ? ", audio of unknown length"
    : `, audio of ${(audio.durationMs / 1000).toFixed(1)} s`;
}

function asked({ model, tries }: { model: string; tries: number }): string {
  return `${code(model)}${tries > 1 ? ` (try ${String(tries)}, after a 429)` : ""}`;
}

function describe(run: ModelRun): string {
  const { cleanup, latencyMs } = run;
  const text =
    cleanup.type === "cleaned"
      ? code(cleanup.text)
      : `**no Limpeza (${cleanup.reason})**, the app would insert the input`;
  return `${asked(run)}, ${showMs(latencyMs)}: ${text}`;
}

function showMs(ms: number | null): string {
  return ms === null ? "-" : `${String(Math.round(ms))} ms`;
}

/**
 * The text as it is. In a code span GitHub neither formats it nor notifies
 * whoever has a name like the one after an `@`, and a long text still wraps.
 */
function code(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const runs = (line.match(/`+/g) ?? []).map((run) => run.length);
      if (runs.length === 0) return `\`${line}\``;
      const fence = "`".repeat(Math.max(...runs) + 1);
      return `${fence} ${line} ${fence}`;
    })
    .join("<br>");
}
