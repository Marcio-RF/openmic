import { cleanUp } from "./cleanup";
import { GROQ_API } from "./groq";
import { whisperLanguage } from "./languages";
import type { ModelChoice, ModelsFile } from "./models";
import type { HttpPort, HttpResult, MultipartPart, Ports } from "./ports";

const TRANSCRIPTION_TIMEOUT_MS = 15_000;

/** A finished recording of a Ditado. */
export interface Recording {
  /** What the HTTP adapter takes as `fileRef`. */
  audioRef: string;
  /** How long the user spoke. */
  durationMs: number;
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

/** "Inserido sem Limpeza": the Limpeza failed, and `text` is the raw text. */
export type DictationWarning = "inserted-without-cleanup";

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
  models: ModelsFile,
  { audioRef, durationMs }: Recording,
): Promise<DictationResult> {
  // Until the user declares others, the Idioma principal is that of the system.
  const language = whisperLanguage(await system.language());
  const transcription = await transcribe(http, models.transcription.default, {
    audioRef,
    language,
  });
  if (transcription.type !== "transcribed") return transcription;

  const rawText = transcription.text;
  const raw = { type: "text", text: rawText, rawText, language } as const;
  if (rawText === "") return { ...raw, cleaned: false, warnings: [] };

  const text = await cleanUp(http, models.cleanup.default, {
    text: rawText,
    language,
    durationMs,
  });
  return text === null
    ? { ...raw, cleaned: false, warnings: ["inserted-without-cleanup"] }
    : { ...raw, text, cleaned: true, warnings: [] };
}

type Transcription = { type: "transcribed"; text: string } | DictationError;

async function transcribe(
  http: HttpPort,
  { model, parameters }: ModelChoice,
  { audioRef, language }: { audioRef: string; language: string | null },
): Promise<Transcription> {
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
  return transcriptionOf(
    await http.send({
      method: "POST",
      url: `${GROQ_API}/audio/transcriptions`,
      timeoutMs: TRANSCRIPTION_TIMEOUT_MS,
      body: { type: "multipart", parts },
    }),
  );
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
        const retryAfterSeconds = secondsIn(headers["retry-after"]);
        return { type: "rate-limited", retryAfterSeconds };
      }
      const text = status === 200 ? transcribedText(body) : null;
      return text === null
        ? { type: "unavailable", status }
        : { type: "transcribed", text };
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
