import { cleanUp } from "./cleanup";
import { takeCleanupNotice } from "./cleanup-notice";
import type { CurrentModels } from "./current-models";
import { GROQ_API, retryAfterSeconds } from "./groq";
import { whisperLanguage } from "./languages";
import type { ModelStatus, ModelStatusStore } from "./model-status";
import type { Choices, ModelChoice, ModelsFile } from "./models";
import type { HttpPort, HttpResult, MultipartPart, Ports } from "./ports";
import { askWithReserve } from "./reserve";
import { DAY_MS, HOUR_MS } from "./time";

const TRANSCRIPTION_TIMEOUT_MS = 15_000;

/** A finished recording of a Ditado. */
export interface Recording {
  /** What the HTTP adapter takes as `fileRef`. */
  audioRef: string;
  /** How long the user spoke. */
  durationMs: number;
}

/** The platform changes `cancelled` when the user cancels the Ditado. */
export interface Cancellation {
  readonly cancelled: boolean;
}

/** Why there is no result of a Ditado: the user no longer wants it. */
export class DictationCancelled extends Error {
  override name = "DictationCancelled";
}

export type DictationResult = DictatedText | DictationError;

export interface DictatedText {
  type: "text";
  /** The text to insert. Empty when no words were heard. */
  text: string;
  /** The text before the Limpeza. */
  rawText: string;
  /** The Whisper code of the language, such as `pt`. Null if unknown. */
  language: string | null;
  /** Whether `text` went through the Limpeza. */
  cleaned: boolean;
  /** What to tell the user. */
  warnings: DictationWarning[];
}

export type DictationWarning =
  /** "Inserido sem Limpeza": the Limpeza failed, and `text` is the raw text. */
  | "inserted-without-cleanup"
  /**
   * "Limpeza indisponível no momento. O texto entra sem Limpeza.": Groq has no
   * model of the Limpeza any more. It comes with the other one, once a day.
   */
  | "cleanup-unavailable";

export type DictationError =
  /** No network, or no answer in time. */
  | { type: "no-connection" }
  /** The time until the usage comes back is null when Groq does not tell. */
  | { type: "rate-limited"; retryAfterSeconds: number | null }
  /** Groq answered that it does not know the key. */
  | { type: "key-refused" }
  | { type: "key-missing" }
  /** Groq answered something else, without a text. */
  | { type: "unavailable"; status: number };

/** Turns the speech in a recording into the text to insert. */
export async function processDictation(
  ports: Ports,
  currentModels: CurrentModels,
  modelStatus: ModelStatusStore,
  recording: Recording,
  cancellation: Cancellation,
): Promise<DictationResult> {
  const models = await currentModels.get();
  const status = await modelStatus.read(models);
  try {
    return await dictate(ports, models, status, recording, cancellation);
  } finally {
    await status.save();
    // In the background: a newer file only helps the next Ditado.
    const isWithoutModels = status.stepsWithoutModels.size > 0;
    void currentModels.refresh(isWithoutModels ? HOUR_MS : DAY_MS);
  }
}

async function dictate(
  { http, storage, clock, system }: Ports,
  models: ModelsFile,
  status: ModelStatus,
  { audioRef, durationMs }: Recording,
  cancellation: Cancellation,
): Promise<DictationResult> {
  // Until the user declares others, the Idioma principal is that of the system.
  const language = whisperLanguage(await system.language());
  const transcription = await transcribe(http, models.transcription, status, {
    audioRef,
    language,
  });
  stopIfCancelled(cancellation);
  if (transcription.type !== "transcribed") return transcription;

  const rawText = transcription.text;
  const raw = { type: "text", text: rawText, rawText, language } as const;
  if (rawText === "") return { ...raw, cleaned: false, warnings: [] };

  const text = await cleanUp({ http, clock }, models.cleanup, status, {
    text: rawText,
    language,
    durationMs,
  });
  stopIfCancelled(cancellation);
  if (text !== null) return { ...raw, text, cleaned: true, warnings: [] };

  const warnings: DictationWarning[] = ["inserted-without-cleanup"];
  if (
    status.stepsWithoutModels.has("cleanup") &&
    (await takeCleanupNotice({ storage, clock }))
  ) {
    warnings.push("cleanup-unavailable");
  }
  return { ...raw, cleaned: false, warnings };
}

function stopIfCancelled({ cancelled }: Cancellation): void {
  if (cancelled) throw new DictationCancelled();
}

type Transcription = { type: "transcribed"; text: string } | DictationError;

interface Speech {
  audioRef: string;
  /** Null to let Groq detect it. */
  language: string | null;
}

async function transcribe(
  http: HttpPort,
  choices: Choices<ModelChoice>,
  status: ModelStatus,
  speech: Speech,
): Promise<Transcription> {
  const results = await askWithReserve(
    "transcription",
    choices,
    status,
    (choice) => sendSpeech(http, choice, speech),
  );
  const [first, last = first] = results.map(transcriptionOf) as [
    Transcription,
    Transcription?,
  ];
  if (first.type !== "rate-limited") return last;
  switch (last.type) {
    case "rate-limited":
      return soonest(first, last);
    // The limit tells the user when to try again, and these do not.
    case "unavailable":
    case "no-connection":
      return first;
    default:
      return last;
  }
}

type RateLimited = Extract<DictationError, { type: "rate-limited" }>;

/** The user can dictate again as soon as one of the models is back. */
function soonest(one: RateLimited, other: RateLimited): RateLimited {
  const seconds = [one, other]
    .map(({ retryAfterSeconds }) => retryAfterSeconds)
    .filter((known) => known !== null);
  return {
    type: "rate-limited",
    retryAfterSeconds: seconds.length > 0 ? Math.min(...seconds) : null,
  };
}

function sendSpeech(
  http: HttpPort,
  { model, parameters }: ModelChoice,
  { audioRef, language }: Speech,
): Promise<HttpResult> {
  const parts: MultipartPart[] = [
    { name: "model", value: model },
    ...Object.entries(parameters).map(([name, value]) => ({
      name,
      value: String(value),
    })),
    // Without it, Groq detects the language.
    ...(language === null ? [] : [{ name: "language", value: language }]),
    { name: "file", fileRef: audioRef },
  ];
  return http.send({
    method: "POST",
    url: `${GROQ_API}/audio/transcriptions`,
    timeoutMs: TRANSCRIPTION_TIMEOUT_MS,
    body: { type: "multipart", parts },
  });
}

function transcriptionOf(result: HttpResult): Transcription {
  switch (result.type) {
    case "timeout":
    case "network-error":
      return { type: "no-connection" };
    case "no-key":
      return { type: "key-missing" };
    case "response": {
      const { status, headers, body } = result;
      if (status === 401) return { type: "key-refused" };
      if (status === 429) {
        return {
          type: "rate-limited",
          retryAfterSeconds: retryAfterSeconds(headers),
        };
      }
      const text = status === 200 ? transcribedText(body) : null;
      return text === null
        ? { type: "unavailable", status }
        : { type: "transcribed", text };
    }
  }
}

/** Null if there is none. An error would quote the body, with what was said. */
function transcribedText(body: string): string | null {
  try {
    const { text } = JSON.parse(body) as { text?: unknown };
    return typeof text === "string" ? text.trim() : null;
  } catch {
    return null;
  }
}
