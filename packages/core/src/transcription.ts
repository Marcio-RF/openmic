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

/**
 * Whisper invents a short text for a silence. Of a quiet recording, a text with
 * both numbers below these was not said by anybody.
 *
 * Measured on a Galaxy S23+ with `whisper-large-v3-turbo`, 5 recordings of each.
 * Characters in a second: 0.3 to 3.2 of a silence, 10.8 or more of a whisper.
 * `avg_logprob`: -0.46 to -0.97 of a silence, -0.27 to -0.47 of a whisper, -0.13
 * to -0.21 of a normal voice. The `no_speech_prob` was 0 in all of them.
 *
 * A single short word, such as "sim", may be below both too, so the platform must
 * not call a recording quiet when it has one in a normal voice. Not measured: a
 * language that writes a word in one or two characters, such as Chinese, whose
 * whispers may be sparse.
 */
const SPARSE_CHARACTERS_PER_SECOND = 5;
const UNSURE_LOGPROB = -0.4;

/** What the transcription works on. */
export interface Speech {
  /** What the HTTP adapter takes as `fileRef`. */
  audioRef: string;
  /** How long the user spoke. */
  durationMs: number;
  /** Whether the platform says that it may have no voice. */
  quiet: boolean;
  /** The Whisper code of the language. Null to let Groq detect it. */
  language: string | null;
  /** The spellings that Whisper should prefer. Null without any. */
  prompt: string | null;
}

export type Transcription = Transcript | DictationError;

export interface Transcript {
  type: "transcribed";
  /** Empty when no words were heard, also if Groq invented some. */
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
  { audioRef, quiet, language, prompt }: Speech,
): Promise<HttpResult> {
  const parts: MultipartPart[] = [
    { name: "model", value: model },
    ...Object.entries(parameters).map(([name, value]) => ({
      name,
      value: String(value),
    })),
    // Only this format has the language that Groq detects without being told
    // one, and how sure it is of the text.
    ...(language === null || quiet
      ? [{ name: "response_format", value: "verbose_json" }]
      : []),
    ...(language === null ? [] : [{ name: "language", value: language }]),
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

function transcriptionOf(result: HttpResult, speech: Speech): Transcription {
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
            text: isInvented(heard, speech) ? "" : heard.text,
            language: speech.language ?? heard.language,
          };
    }
  }
}

/** What Groq says that it heard. */
interface Heard {
  text: string;
  language: string | null;
  /** How sure Groq is of the text: 0 at most. Null when it does not tell. */
  logprob: number | null;
}

function isInvented(
  { text, logprob }: Heard,
  { durationMs, quiet }: Speech,
): boolean {
  return (
    quiet &&
    text.length < (durationMs / 1000) * SPARSE_CHARACTERS_PER_SECOND &&
    logprob !== null &&
    logprob < UNSURE_LOGPROB
  );
}

/** Null if there is none. An error would quote the body, with what was said. */
function transcribed(body: string): Heard | null {
  try {
    const { text, language, segments } = JSON.parse(body) as {
      text?: unknown;
      language?: unknown;
      segments?: unknown;
    };
    return typeof text === "string"
      ? {
          text: text.trim(),
          language: detectedLanguage(language),
          logprob: meanLogprob(segments),
        }
      : null;
  } catch {
    return null;
  }
}

/** Null unless every segment has it. */
function meanLogprob(segments: unknown): number | null {
  if (!Array.isArray(segments) || segments.length === 0) return null;
  let sum = 0;
  for (const segment of segments as ({ avg_logprob?: unknown } | null)[]) {
    const logprob = segment?.avg_logprob;
    if (typeof logprob !== "number") return null;
    sum += logprob;
  }
  return sum / segments.length;
}
