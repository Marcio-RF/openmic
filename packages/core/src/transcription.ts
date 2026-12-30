import { GROQ_API, retryAfterSeconds } from "./groq";
import { detectedLanguage } from "./languages";
import type { ModelChoice } from "./models";
import type { HttpPort, HttpResult, MultipartPart, Ports } from "./ports";
import { askWithReserve, type StepModels } from "./reserve";

/**
 * A Ditado may take four of them and the limit of the Limpeza. `ANSWER_LIMIT` in
 * the `session.rs` of the Windows app has to be longer than that.
 */
const TRANSCRIPTION_TIMEOUT_MS = 15_000;

/** What the transcription works on. */
export interface Speech {
  /** What the HTTP adapter takes as `fileRef`. */
  audioRef: string;
  /** The Whisper code of the language. Null to let Groq detect it. */
  language: string | null;
  /** The spellings that Whisper should prefer. Null without any. */
  prompt: string | null;
}

export type Transcription = Transcript | DictationError;

export interface Transcript {
  type: "transcribed";
  /** Empty when no words were heard. */
  text: string;
  /**
   * The Whisper code of the language: the one that Groq was told, or the one it
   * detected. Null if it did not give one that Whisper has.
   */
  language: string | null;
}

/** Why a Ditado has no text. */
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

/** Asks the reserve too, when the default model cannot be used. */
export async function transcribe(
  { http }: Pick<Ports, "http">,
  models: StepModels<ModelChoice>,
  speech: Speech,
): Promise<Transcription> {
  const results = await askWithReserve(models, (choice) =>
    sendSpeech(http, choice, speech),
  );
  const [first, last = first] = results.map((result) =>
    transcriptionOf(result, speech),
  ) as [Transcription, Transcription?];
  if (last.type === "transcribed") models.trace.succeeded();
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
  { audioRef, language, prompt }: Speech,
): Promise<HttpResult> {
  const parts: MultipartPart[] = [
    { name: "model", value: model },
    ...Object.entries(parameters).map(([name, value]) => ({
      name,
      value: String(value),
    })),
    // Without a language, Groq detects it, and only this format has it.
    language === null
      ? { name: "response_format", value: "verbose_json" }
      : { name: "language", value: language },
    ...(prompt === null ? [] : [{ name: "prompt", value: prompt }]),
    { name: "file", fileRef: audioRef },
  ];
  return http.send({
    method: "POST",
    url: `${GROQ_API}/audio/transcriptions`,
    timeoutMs: TRANSCRIPTION_TIMEOUT_MS,
    body: { type: "multipart", parts },
  });
}

function transcriptionOf(
  result: HttpResult,
  { language }: Speech,
): Transcription {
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
      const heard = status === 200 ? transcribed(body) : null;
      return heard === null
        ? { type: "unavailable", status }
        : {
            type: "transcribed",
            text: heard.text,
            language: language ?? heard.language,
          };
    }
  }
}

/** Null if there is none. An error would quote the body, with what was said. */
function transcribed(
  body: string,
): { text: string; language: string | null } | null {
  try {
    const { text, language } = JSON.parse(body) as {
      text?: unknown;
      language?: unknown;
    };
    return typeof text === "string"
      ? { text: text.trim(), language: detectedLanguage(language) }
      : null;
  } catch {
    return null;
  }
}
