import { GROQ_API } from "./groq";
import { whisperLanguage } from "./languages";
import type { HttpResult, MultipartPart, Ports } from "./ports";

const TRANSCRIPTION_MODEL = "whisper-large-v3-turbo";
const TRANSCRIPTION_TIMEOUT_MS = 15_000;

/** A finished recording of a Ditado. */
export interface Recording {
  /** What the HTTP adapter takes as `fileRef`. */
  audioRef: string;
  /** How long the user spoke. */
  durationMs: number;
}

export type DictationResult =
  /** The text to insert. Empty when no words were heard. */
  { type: "text"; text: string } | DictationError;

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
  { http, system }: Pick<Ports, "http" | "system">,
  { audioRef }: Recording,
): Promise<DictationResult> {
  // Until the user declares others, the Idioma principal is that of the system.
  const language = whisperLanguage(await system.language());
  const parts: MultipartPart[] = [
    { name: "model", value: TRANSCRIPTION_MODEL },
    { name: "temperature", value: "0" },
    // Without it, Groq detects the language.
    ...(language === null ? [] : [{ name: "language", value: language }]),
    { name: "file", fileRef: audioRef },
  ];
  return resultOf(
    await http.send({
      method: "POST",
      url: `${GROQ_API}/audio/transcriptions`,
      timeoutMs: TRANSCRIPTION_TIMEOUT_MS,
      body: { type: "multipart", parts },
    }),
  );
}

function resultOf(result: HttpResult): DictationResult {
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
        const retryAfterSeconds = secondsIn(headers["retry-after"]);
        return { type: "rate-limited", retryAfterSeconds };
      }
      const text = status === 200 ? transcribedText(body) : null;
      return text === null
        ? { type: "unavailable", status }
        : { type: "text", text };
    }
  }
}

function secondsIn(header: string | undefined): number | null {
  return header !== undefined && /^\d+(\.\d+)?$/.test(header)
    ? Math.ceil(Number(header))
    : null;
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
