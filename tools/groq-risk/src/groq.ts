import { normalizeLanguage } from "./language.ts";
import { readRateLimit, type RateLimit } from "./quota.ts";
import { redact } from "./redact.ts";

const ENDPOINT = "https://api.groq.com/openai/v1/audio/transcriptions";
const TIMEOUT_MS = 120_000;
const LONGEST_WAIT_S = 120;

export type Model = "whisper-large-v3-turbo" | "whisper-large-v3";

export interface GroqOptions {
  apiKey: string;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  sleep: (ms: number) => Promise<void>;
  /** Local progress. It never receives the key. */
  log: (line: string) => void;
}

export interface TranscriptionRequest {
  model: Model;
  fileName: string;
  audio: Uint8Array<ArrayBuffer>;
  prompt?: string;
}

export type Transcription =
  | { type: "ok"; language: string | null; text: string }
  /** The reason goes into the public summary, so it never quotes Groq's message. */
  | { type: "failed"; reason: string };

export class Groq {
  requests = 0;
  readonly #options: GroqOptions;

  constructor(options: GroqOptions) {
    this.#options = options;
  }

  /** Waits for a short rate limit and tries once more. */
  async transcribe(request: TranscriptionRequest): Promise<Transcription> {
    const first = await this.send(request);
    const { retryAfterS } = first;
    if (retryAfterS === null || retryAfterS > LONGEST_WAIT_S) {
      return first.transcription;
    }
    this.#options.log(`  rate limited, waiting ${String(retryAfterS)} s`);
    await this.#options.sleep(retryAfterS * 1000);
    return (await this.send(request)).transcription;
  }

  /** One request, with what its headers say. Throws only if the key is refused. */
  async send({ model, fileName, audio, prompt }: TranscriptionRequest): Promise<{
    transcription: Transcription;
    rateLimit: RateLimit;
    retryAfterS: number | null;
  }> {
    const { apiKey, fetch, log } = this.#options;
    const form = new FormData();
    form.set("file", new Blob([audio]), fileName);
    form.set("model", model);
    form.set("response_format", "verbose_json");
    form.set("temperature", "0");
    if (prompt !== undefined) form.set("prompt", prompt);

    let response: Response;
    let body: string;
    this.requests++;
    try {
      response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}` },
        body: form,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      body = await response.text();
    } catch (error) {
      log(`  ${redact(String(error), apiKey)}`);
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      return {
        transcription: {
          type: "failed",
          reason: timedOut ? "timeout" : "network error",
        },
        rateLimit: { limit: null, remaining: null },
        retryAfterS: null,
      };
    }

    if (response.status === 401) throw new Error("Groq refused the key (401)");
    if (!response.ok) log(`  ${redact(body.slice(0, 500), apiKey)}`);
    return {
      transcription: readTranscription(response, body),
      rateLimit: readRateLimit(response.headers),
      retryAfterS: response.status === 429 ? readRetryAfter(response) : null,
    };
  }
}

function readTranscription(response: Response, body: string): Transcription {
  const json = parseObject(body);
  if (!response.ok) {
    const code = (json?.["error"] as { code?: unknown } | undefined)?.code;
    const shown =
      typeof code === "string" && /^[a-z_]{1,40}$/.test(code) ? ` ${code}` : "";
    return {
      type: "failed",
      reason: `HTTP ${String(response.status)}${shown}`,
    };
  }
  if (typeof json?.["text"] !== "string") {
    return { type: "failed", reason: "unexpected response" };
  }
  return {
    type: "ok",
    language: normalizeLanguage(json["language"]),
    text: json["text"],
  };
}

function parseObject(body: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function readRetryAfter(response: Response): number | null {
  const value = response.headers.get("retry-after");
  return value !== null && /^\d+(\.\d+)?$/.test(value) ? Number(value) : null;
}
