import {
  Groq,
  type GroqOptions,
  type Model,
  type Transcription,
} from "./groq.ts";
import { compareDetection, type Comparison } from "./language.ts";
import { silentWav } from "./probe-audio.ts";
import {
  FALLBACK_PROBES,
  judgeQuota,
  type QuotaVerdict,
  type RateLimit,
} from "./quota.ts";
import { termsAgainst } from "./terms.ts";

const TURBO = "whisper-large-v3-turbo";
const FALLBACK = "whisper-large-v3";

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
  /** Both `null` when the first request detected nothing to compare with. */
  promptLanguage: string | null;
  withPrompt: Transcription | null;
  change: Comparison;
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
  const before = languageOf(withoutPrompt);
  const base = { audio: audio.number, spoken: audio.spoken, model, withoutPrompt };
  if (before === null) {
    return { ...base, promptLanguage: null, withPrompt: null, change: "unknown" };
  }

  const terms = termsAgainst(before);
  const withPrompt = await transcribe(`${terms.language} Termos`, terms.prompt);
  return {
    ...base,
    promptLanguage: terms.language,
    withPrompt,
    change: compareDetection(before, languageOf(withPrompt)),
  };
}

export function languageOf(result: Transcription | null): string | null {
  return result?.type === "ok" ? result.language : null;
}
