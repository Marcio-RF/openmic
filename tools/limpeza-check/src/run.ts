import {
  createCore,
  type DictationResult,
  type HttpPort,
  type HttpRequest,
  type HttpResult,
  type JsonValue,
  type ModelsFile,
  type Ports,
} from "@openmic/core";
import type { Case } from "./cases.ts";
import { GroqHttp, isTranscription, type GroqOptions } from "./groq.ts";

export const CHOICES = ["default", "reserve"] as const;
export type Choice = (typeof CHOICES)[number];

export interface Audio {
  /** What `readAudio` takes. */
  ref: string;
  durationMs: number;
}

export interface RunOptions extends GroqOptions {
  /** The audio of a case. Null if there is none yet. */
  findAudio: (id: string) => Promise<Audio | null>;
}

export interface Report {
  models: ModelsFile;
  requests: number;
  cases: CaseReport[];
}

export interface CaseReport {
  case: Case;
  result: CaseResult;
}

export type CaseResult =
  /** There is no audio. */
  | { type: "skipped" }
  /** There is no text to judge. */
  | { type: "failed"; reason: string }
  | ({
      type: "ran";
      /** The text before the Limpeza. */
      input: string;
      /** How long the speech is. Null for a case that starts from a text. */
      audioMs: number | null;
    } & Record<Choice, ModelRun>);

export interface ModelRun {
  limpeza:
    | { type: "cleaned"; text: string }
    /** The app would insert the text without the Limpeza. */
    | { type: "failed"; reason: string };
  /**
   * From the end of the speech to the text, or of the Limpeza alone for a case
   * that starts from a text. Null when a failure cut it short.
   */
  latencyMs: number | null;
}

export async function runCheck(
  cases: readonly Case[],
  models: ModelsFile,
  options: RunOptions,
): Promise<Report> {
  const groq = new GroqHttp(options);
  const reports: CaseReport[] = [];
  for (const [index, each] of cases.entries()) {
    options.log(`${String(index + 1)}/${String(cases.length)} ${each.id}`);
    const result = await runCase(groq, each, models, options);
    if (result.type === "skipped") {
      options.log(`  warning: no audio ${each.id}.*, skipped`);
    }
    if (result.type === "failed") options.log(`  failed: ${result.reason}`);
    reports.push({ case: each, result });
  }
  return { models, requests: groq.requests, cases: reports };
}

async function runCase(
  groq: GroqHttp,
  { id, language, source }: Case,
  models: ModelsFile,
  { findAudio, log }: RunOptions,
): Promise<CaseResult> {
  let audio: Audio | null = null;
  if (source.type === "audio") {
    try {
      audio = await findAudio(id);
    } catch (error) {
      log(`  ${String(error)}`);
      return { type: "failed", reason: "the audio could not be read" };
    }
    if (audio === null) return { type: "skipped" };
  }

  const http = new TranscribedOnce(
    groq,
    source.type === "text" ? source.text : null,
  );
  const dictate = async (choice: Choice): Promise<DictationResult> => {
    const result = await createCore(
      portsOf(http, language),
      only(models, choice),
    ).processDictation({
      audioRef: audio?.ref ?? id,
      durationMs:
        audio?.durationMs ??
        (source.type === "text" ? spokenMs(source.text) : 0),
    });
    // The rest of the run would only fail too.
    if (groq.keyRefused) throw new Error("Groq refused the key (401)");
    return result;
  };

  const start = groq.exchanges.length;
  const first = await dictate("default");
  const exchanges = groq.exchanges.slice(start);
  const transcriptions = exchanges.filter(
    ({ step }) => step === "transcription",
  );
  if (first.type !== "text") {
    const outcome = transcriptions.at(-1)?.outcome ?? first.type;
    return { type: "failed", reason: `transcription: ${outcome}` };
  }
  if (first.rawText === "") {
    return { type: "failed", reason: "nothing was heard" };
  }
  const transcriptionMs = sum(transcriptions.map(({ ms }) => ms));

  const modelRun = (result: DictationResult, from: number): ModelRun => {
    const limpezas = groq.exchanges
      .slice(from)
      .filter(({ step }) => step === "cleanup");
    const latencyMs = transcriptionMs + sum(limpezas.map(({ ms }) => ms));
    if (result.type === "text" && result.cleaned) {
      return { limpeza: { type: "cleaned", text: result.text }, latencyMs };
    }
    const outcome = limpezas.at(-1)?.outcome ?? "not sent";
    return {
      limpeza: {
        type: "failed",
        reason: outcome === "HTTP 200" ? "no complete text" : outcome,
      },
      latencyMs: outcome === "timeout" ? latencyMs : null,
    };
  };

  const firstRun = modelRun(first, start);
  const secondStart = groq.exchanges.length;
  return {
    type: "ran",
    input: first.rawText,
    audioMs: audio?.durationMs ?? null,
    default: firstRun,
    reserve: modelRun(await dictate("reserve"), secondStart),
  };
}

/**
 * The models file with a single choice for the Limpeza. As the reserve is the
 * same model, no text of one model can pass for a text of the other.
 */
function only(models: ModelsFile, choice: Choice): ModelsFile {
  const chosen = models.cleanup[choice];
  return { ...models, cleanup: { default: chosen, reserve: chosen } };
}

/**
 * Gives the core a text that is already transcribed, in place of asking Groq:
 * the one of the case, or the one of the first transcription of its audio.
 */
class TranscribedOnce implements HttpPort {
  #answer: HttpResult | null;
  readonly #http: HttpPort;

  constructor(http: HttpPort, text: string | null) {
    this.#http = http;
    this.#answer =
      text === null
        ? null
        : {
            type: "response",
            status: 200,
            headers: {},
            body: JSON.stringify({ text }),
          };
  }

  async send(request: HttpRequest): Promise<HttpResult> {
    if (!isTranscription(request)) return this.#http.send(request);
    if (this.#answer !== null) return this.#answer;
    const result = await this.#http.send(request);
    if (result.type === "response" && result.status === 200) {
      this.#answer = result;
    }
    return result;
  }
}

/** Each dictation starts without documents, as in an app just installed. */
function portsOf(http: HttpPort, language: string): Ports {
  const documents = new Map<string, JsonValue>();
  return {
    http,
    storage: {
      read: (name) => Promise.resolve(documents.get(name) ?? null),
      write: (name, document) => {
        documents.set(name, document);
        return Promise.resolve();
      },
    },
    clock: { now: () => Date.now() },
    system: { language: () => Promise.resolve(language) },
  };
}

/** How long a text takes to say, at 150 words a minute. It sets the time limit. */
function spokenMs(text: string): number {
  return text.split(/\s+/).length * 400;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
