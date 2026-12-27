import type {
  HttpBody,
  HttpPort,
  HttpRequest,
  HttpResult,
} from "@openmic/core";
import { redact } from "@openmic/groq-risk/redact";

const GROQ = "https://api.groq.com/";
const LONGEST_WAIT_S = 120;
const MAX_TRIES = 4;
/** Groq takes 10 transcriptions a minute from a free account. */
const TRANSCRIPTION_INTERVAL_MS = 6_500;

export interface AudioFile {
  fileName: string;
  bytes: Uint8Array<ArrayBuffer>;
}

export interface GroqOptions {
  apiKey: string;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  sleep: (ms: number) => Promise<void>;
  /** Milliseconds of a clock that never goes back. */
  now: () => number;
  /** Local progress. It never receives the key. */
  log: (line: string) => void;
  /** Reads what the core asks for by its `audioRef`. */
  readAudio: (ref: string) => Promise<AudioFile>;
}

/** What came of one request of the core. */
export interface Exchange {
  step: "transcription" | "cleanup";
  /** The model that was asked. */
  model: string;
  /** Goes into the public summary, so it never quotes Groq's message. */
  outcome: string;
  /** The time of the last try, without the waits for the rate limit. */
  ms: number;
  /** More than one when Groq answered 429 before. */
  tries: number;
}

/** The HTTP port of the core, which waits for the rate limits of Groq. */
export class GroqHttp implements HttpPort {
  readonly exchanges: Exchange[] = [];
  #requests = 0;
  #keyRefused = false;
  #lastTranscriptionAt = -Infinity;
  /** The answer of the models that have no quota for a long time. */
  readonly #exhausted = new Map<string, HttpResult>();
  readonly #options: GroqOptions;

  constructor(options: GroqOptions) {
    if (options.apiKey.trim() === "") throw new Error("The Groq key is empty");
    this.#options = options;
  }

  /** How many requests Groq received. */
  get requests(): number {
    return this.#requests;
  }

  /** The core takes a refused key in the Limpeza as any other failure. */
  get keyRefused(): boolean {
    return this.#keyRefused;
  }

  async send(request: HttpRequest): Promise<HttpResult> {
    if (!request.url.startsWith(GROQ)) {
      throw new Error("The core asked for an address that is not of Groq");
    }
    const step = isTranscription(request) ? "transcription" : "cleanup";
    const model = modelOf(request.body);
    const exhausted = this.#exhausted.get(model);
    const { result, ms, tries } =
      exhausted === undefined
        ? await this.#sendWithinLimits(request, step, model)
        : { result: exhausted, ms: 0, tries: 0 };
    this.exchanges.push({
      step,
      model,
      outcome: outcomeOf(result),
      ms,
      tries,
    });
    return result;
  }

  async #sendWithinLimits(
    request: HttpRequest,
    step: Exchange["step"],
    model: string,
  ): Promise<{ result: HttpResult; ms: number; tries: number }> {
    const { sleep, log } = this.#options;
    for (let tries = 1; ; tries++) {
      if (step === "transcription") await this.#paceTranscription();
      const sent = { ...(await this.#sendOnce(request)), tries };
      const { result } = sent;
      if (result.type !== "response") return sent;
      if (result.status === 401) this.#keyRefused = true;
      const retryAfterS =
        result.status === 429 ? secondsIn(result.headers["retry-after"]) : null;
      if (retryAfterS === null) return sent;
      if (retryAfterS > LONGEST_WAIT_S) {
        log(`  no quota left for ${model}, not asking it again`);
        this.#exhausted.set(model, result);
        return sent;
      }
      if (tries === MAX_TRIES) return sent;
      log(`  rate limited, waiting ${String(retryAfterS)} s`);
      await sleep(retryAfterS * 1000);
    }
  }

  async #paceTranscription(): Promise<void> {
    const { now, sleep } = this.#options;
    const wait = this.#lastTranscriptionAt + TRANSCRIPTION_INTERVAL_MS - now();
    if (wait > 0) await sleep(wait);
    this.#lastTranscriptionAt = now();
  }

  async #sendOnce(
    request: HttpRequest,
  ): Promise<{ result: HttpResult; ms: number }> {
    const { apiKey, fetch, now, log } = this.#options;
    const body = await this.#bodyOf(request.body);
    this.#requests++;
    const start = now();
    try {
      const response = await fetch(request.url, {
        method: request.method,
        headers: {
          ...request.headers,
          ...(typeof body === "string"
            ? { "content-type": "application/json" }
            : {}),
          authorization: `Bearer ${apiKey}`,
        },
        ...(body === undefined ? {} : { body }),
        redirect: "manual",
        signal: AbortSignal.timeout(request.timeoutMs),
      });
      const text = await response.text();
      const ms = now() - start;
      if (!response.ok) log(`  ${redact(text, apiKey).slice(0, 500)}`);
      const headers = Object.fromEntries(response.headers);
      return {
        result: {
          type: "response",
          status: response.status,
          headers,
          body: text,
        },
        ms,
      };
    } catch (error) {
      const ms = now() - start;
      log(`  ${redact(String(error), apiKey)}`);
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      return { result: { type: timedOut ? "timeout" : "network-error" }, ms };
    }
  }

  async #bodyOf(
    body: HttpBody | undefined,
  ): Promise<string | FormData | undefined> {
    if (body === undefined) return undefined;
    if (body.type === "json") return JSON.stringify(body.value);
    const form = new FormData();
    for (const part of body.parts) {
      if ("value" in part) {
        form.append(part.name, part.value);
      } else {
        const { fileName, bytes } = await this.#options.readAudio(part.fileRef);
        form.append(part.name, new Blob([bytes]), fileName);
      }
    }
    return form;
  }
}

export function isTranscription({ url }: HttpRequest): boolean {
  return url.endsWith("/audio/transcriptions");
}

function modelOf(body: HttpBody | undefined): string {
  const model =
    body?.type === "json"
      ? (Object(body.value) as { model?: unknown }).model
      : body?.parts
          .filter((part) => "value" in part)
          .find(({ name }) => name === "model")?.value;
  return typeof model === "string" ? model : "";
}

function outcomeOf(result: HttpResult): string {
  switch (result.type) {
    case "response": {
      // It comes without a time to wait for, because waiting does not help.
      const isTooLarge =
        result.status === 429 && /request too large/i.test(result.body);
      return `HTTP ${String(result.status)}${isTooLarge ? ", request too large" : ""}`;
    }
    case "network-error":
      return "network error";
    default:
      return result.type;
  }
}

function secondsIn(header: string | undefined): number | null {
  return header !== undefined && /^\d+(\.\d+)?$/.test(header)
    ? Number(header)
    : null;
}
