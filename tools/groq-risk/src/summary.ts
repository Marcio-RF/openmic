import type { Transcription } from "./groq.ts";
import { languageOf, type Detection, type Report } from "./run.ts";

/** Markdown for a public issue: no transcribed text and no file names. */
export function formatSummary({ detections, quota, requests }: Report): string {
  return [
    "## Groq risk check",
    "",
    `${String(requests)} requests, \`verbose_json\`, temperature 0, never with \`language\`.`,
    "",
    "| Audio | Spoken | Model | Detected | Termos in the prompt | Detected with prompt | Detection |",
    "|---|---|---|---|---|---|---|",
    ...detections.map(formatRow),
    "",
    `- **Detected language:** ${describeDetection(detections)}`,
    `- **Termos in another language:** ${describePrompt(detections)}`,
    `- **Mixed audio:** ${describeMixed(detections)}`,
    `- **Quota of \`whisper-large-v3\`:** ${describeQuota(quota)}`,
  ].join("\n");
}

function formatRow(detection: Detection): string {
  const { audio, spoken, model, promptLanguage, change } = detection;
  const cells = [
    String(audio),
    spoken.join(" + ") || "not declared",
    `\`${model}\``,
    describe(detection.withoutPrompt),
    promptLanguage ?? "-",
    describe(detection.withPrompt),
    change === "changed" ? "**changed**" : change,
  ];
  return `| ${cells.join(" | ")} |`;
}

function describe(result: Transcription | null): string {
  if (result === null) return "-";
  if (result.type === "failed") return `failed: ${result.reason}`;
  return result.language ?? "not returned";
}

function describeDetection(detections: Detection[]): string {
  const succeeded = detections.filter(
    ({ withoutPrompt }) => withoutPrompt.type === "ok",
  );
  const detected = succeeded.filter(
    ({ withoutPrompt }) => languageOf(withoutPrompt) !== null,
  );
  const checkable = detected.filter(({ spoken }) => spoken.length === 1);
  const right = checkable.filter(
    ({ spoken, withoutPrompt }) => spoken[0] === languageOf(withoutPrompt),
  );
  const match =
    checkable.length === 0
      ? "no audio of a single language was declared, so accuracy was not checked."
      : `it matched the spoken language in ${ratio(right, checkable)}.`;
  return `Groq returned a language in ${ratio(detected, succeeded)} successful transcriptions without a prompt; ${match}`;
}

function describePrompt(detections: Detection[]): string {
  const compared = detections.filter(({ change }) => change !== "unknown");
  if (compared.length === 0) return "nothing to compare.";
  const changed = compared.filter(({ change }) => change === "changed");
  return `the prompt changed the detection in ${ratio(changed, compared)} comparisons.`;
}

function describeMixed(detections: Detection[]): string {
  const mixed = detections.filter(({ spoken }) => spoken.length > 1);
  if (mixed.length === 0) {
    return "no audio was declared as mixed (`--spoken 3=pt+en`).";
  }
  const results = mixed.map(
    ({ audio, spoken, model, withoutPrompt }) =>
      `audio ${String(audio)} (${spoken.join(" + ")}), \`${model}\`: ${describe(withoutPrompt)}`,
  );
  return `${results.join("; ")}.`;
}

function describeQuota({ verdict, readings }: Report["quota"]): string {
  const verdicts = {
    separate: "**separate** from the turbo model's.",
    shared: "**shared** with the turbo model.",
    unknown: "**inconclusive** from these headers.",
  };
  const steps = readings.map(
    ({ model, remaining, limit }) =>
      `${model === "whisper-large-v3" ? "v3" : "turbo"} ${String(remaining ?? "?")}/${String(limit ?? "?")}`,
  );
  return `${verdicts[verdict]} Requests left today after each request, in order: ${steps.join(", ")}. The headers cover requests per day, not seconds of audio.`;
}

function ratio(part: unknown[], whole: unknown[]): string {
  return `${String(part.length)} of ${String(whole.length)}`;
}
