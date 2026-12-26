import { FALLBACK, type Transcription } from "./groq.ts";
import type { PromptEffect } from "./language.ts";
import { latestHeaders } from "./quota.ts";
import { languageOf, type Detection, type Report } from "./run.ts";

const effects: Record<PromptEffect, string> = {
  "other language only": "changed only with Termos in another language",
  "any prompt": "changed with any prompt",
  "own language only": "changed only with Termos in its own language",
  "changed without control": "changed, with no control to tell why",
  unchanged: "unchanged",
  unknown: "unknown",
};

/** Markdown for a public issue: no transcribed text and no file names. */
export function formatSummary({ detections, quota, requests }: Report): string {
  return [
    "## Groq risk check",
    "",
    `${String(requests)} requests, \`verbose_json\`, temperature 0, never with \`language\`.`,
    "",
    "| Audio | Spoken | Model | Detected | With Termos in another language | With Termos in the detected language | Effect of the prompt |",
    "|---|---|---|---|---|---|---|",
    ...detections.map(formatRow),
    "",
    `- **Detected language:** ${describeDetection(detections)}`,
    `- **Termos in another language:** ${describePrompt(detections)}`,
    `- **Mixed audio:** ${describeMixed(detections)}`,
    `- **Quota of \`${FALLBACK}\`:** ${describeQuota(quota)}`,
    `- **Rate-limit headers, last values:** ${describeHeaders(quota)}`,
  ].join("\n");
}

function formatRow(detection: Detection): string {
  const { audio, spoken, model, withoutPrompt, comparison } = detection;
  const cells = [
    String(audio),
    spoken.join(" + ") || "not declared",
    `\`${model}\``,
    describe(withoutPrompt),
    ...(comparison === null
      ? ["-", "-", "not compared"]
      : [
          `${describe(comparison.withOtherLanguage)} (${comparison.otherLanguage} Termos)`,
          describe(comparison.withOwnLanguage),
          describeEffect(comparison.effect),
        ]),
  ];
  return `| ${cells.join(" | ")} |`;
}

function describeEffect(effect: PromptEffect): string {
  const text = effects[effect];
  return text.startsWith("changed") ? `**${text}**` : text;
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
  const found = detections.flatMap(
    ({ comparison }) => comparison?.effect ?? [],
  );
  if (found.length === 0) return "nothing to compare.";
  const counts = (Object.keys(effects) as PromptEffect[])
    .map((effect) => ({
      text: effects[effect],
      count: found.filter((each) => each === effect).length,
    }))
    .filter(({ count }) => count > 0)
    .map(({ text, count }) => `${String(count)} ${text}`);
  return `in ${String(found.length)} comparisons: ${counts.join(", ")}.`;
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
      `${model === FALLBACK ? "v3" : "turbo"} ${String(remaining ?? "?")}/${String(limit ?? "?")}`,
  );
  return `${verdicts[verdict]} Requests left today after each request, in order: ${steps.join(", ")}. The verdict covers only what these headers show, requests per day: a limit they leave out, such as seconds of audio, may behave otherwise.`;
}

function describeHeaders({ readings }: Report["quota"]): string {
  const models = [...latestHeaders(readings)].map(([model, headers]) => {
    const shown = Object.entries(headers).map(
      ([name, value]) => `\`${name}\` ${value}`,
    );
    return `\`${model}\`: ${shown.join(", ") || "none"}`;
  });
  return `${models.join("; ")}.`;
}

function ratio(part: unknown[], whole: unknown[]): string {
  return `${String(part.length)} of ${String(whole.length)}`;
}
