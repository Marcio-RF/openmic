import {
  FALLBACK,
  Groq,
  TURBO,
  type GroqOptions,
  type Model,
  type Transcription,
} from "./groq.ts";
import { judgePrompt, type PromptEffect } from "./language.ts";
import { silentWav } from "./probe-audio.ts";
import {
  FALLBACK_PROBES,
  judgeQuota,
  type QuotaVerdict,
  type RateLimit,
} from "./quota.ts";
import { termsAgainst, termsIn } from "./terms.ts";

export interface Audio {
  /** Its position in the folder: the only name it has outside this machine. */
  number: number;
  extension: string;
  /** Empty when not declared. */
  spoken: string[];
  read: () => Promise<Uint8Array<ArrayBuffer>>;
}

export interface Detection {
  audio: number;
  spoken: string[];
  model: Model;
  withoutPrompt: Transcription;
  /** `null` on the fallback model, or when nothing was detected to compare with. */
  comparison: PromptComparison | null;
}

export interface PromptComparison {
  /** The language of the Termos, other than the detected one. */
  otherLanguage: string;
  withOtherLanguage: Transcription;
  /** The control. `null` when there are no Termos in the detected language. */
  withOwnLanguage: Transcription | null;
  effect: PromptEffect;
}

export interface Report {
  requests: number;
  detections: Detection[];
  quota: {
    verdict: QuotaVerdict;
    readings: ({ model: Model } & RateLimit)[];
  };
}

export interface RunOptions extends GroqOptions {
  /** Send the transcribed text to `log`. */
  transcripts: boolean;
}

export async function runRiskCheck(
  audios: readonly Audio[],
  options: RunOptions,
): Promise<Report> {
  const groq = new Groq(options);
  // First, so that no other request of this run moves the counters.
  const quota = await probeQuota(groq, options);
  const detections: Detection[] = [];
  for (const audio of audios) {
    for (const model of [TURBO, FALLBACK] as const) {
      detections.push(await detect(groq, audio, model, options));
    }
  }
  return { requests: groq.requests, detections, quota };
}

async function probeQuota(
  groq: Groq,
  { log }: RunOptions,
): Promise<Report["quota"]> {
  const audio = silentWav();
  const models: Model[] = [
    TURBO,
    ...Array<Model>(FALLBACK_PROBES).fill(FALLBACK),
    TURBO,
  ];
  const readings: Report["quota"]["readings"] = [];
  for (const model of models) {
    log(`quota probe, ${model}`);
    const { rateLimit } = await groq.send({
      model,
      audio,
      fileName: "probe.wav",
    });
    readings.push({ model, ...rateLimit });
  }
  return { verdict: judgeQuota(readings), readings };
}

async function detect(
  groq: Groq,
  audio: Audio,
  model: Model,
  { log, transcripts }: RunOptions,
): Promise<Detection> {
  const bytes = await audio.read();
  const transcribe = async (label: string, prompt?: string) => {
    log(`audio ${String(audio.number)}, ${model}, ${label}`);
    const result = await groq.transcribe({
      model,
      audio: bytes,
      fileName: `audio-${String(audio.number)}${audio.extension}`,
      ...(prompt === undefined ? {} : { prompt }),
    });
    if (transcripts && result.type === "ok") log(`  ${result.text.trim()}`);
    return result;
  };

  const withoutPrompt = await transcribe("no prompt");
  const detected = languageOf(withoutPrompt);
  const base = {
    audio: audio.number,
    spoken: audio.spoken,
    model,
    withoutPrompt,
  };
  // The default model is enough to see what a prompt does, in fewer requests.
  if (model !== TURBO || detected === null)
    return { ...base, comparison: null };

  const other = termsAgainst(detected);
  const withOtherLanguage = await transcribe(
    `${other.language} Termos`,
    other.prompt,
  );
  const own = termsIn(detected);
  const withOwnLanguage =
    own === null ? null : await transcribe(`control, ${detected} Termos`, own);
  return {
    ...base,
    comparison: {
      otherLanguage: other.language,
      withOtherLanguage,
      withOwnLanguage,
      effect: judgePrompt(
        detected,
        languageOf(withOtherLanguage),
        languageOf(withOwnLanguage),
      ),
    },
  };
}

export function languageOf(result: Transcription | null): string | null {
  return result?.type === "ok" ? result.language : null;
}
