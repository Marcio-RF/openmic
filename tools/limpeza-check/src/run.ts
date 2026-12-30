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
import { languageOfTag } from "@openmic/groq-risk/language";
import type { Case } from "./cases.ts";
import {
  GroqHttp,
  isTranscription,
  type Exchange,
  type GroqOptions,
} from "./groq.ts";

export const CHOICES = ["default", "reserve"] as const;
export type Choice = (typeof CHOICES)[number];

export interface Audio {
  /** What `readAudio` takes. */
  ref: string;
  /** Null when the file does not say. */
  durationMs: number | null;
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
  | {
      type: "failed";
      reason: string;
      /** How long the speech is. Null when there is none or it is unknown. */
      durationMs: number | null;
    }
  | ({
      type: "ran";
      /** The text before the Limpeza. */
      input: string;
      /** Null for a case that starts from a text. */
      audio: Transcribed | null;
    } & Record<Choice, ModelRun>);

/** What was asked of a model, as it was really sent. */
interface Asked {
  model: string;
  /** More than one when Groq answered 429 before. */
  tries: number;
}

export interface Transcribed extends Asked {
  /** How long the speech is. Null when the file does not say. */
  durationMs: number | null;
}

export interface ModelRun extends Asked {
  cleanup:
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
  { id, language, source, terms }: Case,
  models: ModelsFile,
  { findAudio, log }: RunOptions,
): Promise<CaseResult> {
  let audio: Audio | null = null;
  if (source.type === "audio") {
    try {
      audio = await findAudio(id);
    } catch (error) {
      log(`  ${String(error)}`);
      const reason = "the audio could not be read";
      return { type: "failed", reason, durationMs: null };
    }
    if (audio === null) return { type: "skipped" };
  }

  if (audio?.durationMs === null) {
    log("  warning: the file does not say how long it is, no latency");
  }

  const dictate = async (
    choice: Choice,
    transcription: HttpResult | null,
  ): Promise<Dictation> => {
    const start = groq.exchanges.length;
    const http = new OncePerStep(groq, transcription);
    const core = createCore(
      portsOf(http, language),
      withoutReserves(models, choice),
    );
    for (const spelling of terms) {
      const { type } = await core.addTerm({ spelling, heardForms: [] });
      if (type === "refused") {
        throw new Error(`Case ${id}: the core refused the Termo ${spelling}`);
      }
    }
    const result = await core.processDictation({
      audioRef: audio?.ref ?? id,
      durationMs:
        audio?.durationMs ??
        spokenMs(source.type === "text" ? source.text : source.script),
    });
    // The rest of the run would only fail too.
    if (groq.keyRefused) throw new Error("Groq refused the key (401)");
    const sent = groq.exchanges.slice(start);
    return {
      result,
      transcription: http.transcription,
      transcribed: sent.find(({ step }) => step === "transcription"),
      cleaned: sent.find(({ step }) => step === "cleanup"),
    };
  };

  const first = await dictate(
    "default",
    source.type === "text"
      ? transcriptionOf({ text: source.text, language })
      : null,
  );
  const { result, transcribed } = first;
  const durationMs = audio?.durationMs ?? null;
  if (result.type !== "text") {
    const outcome = transcribed?.outcome ?? result.type;
    return { type: "failed", reason: `transcription: ${outcome}`, durationMs };
  }
  if (result.rawText === "") {
    return { type: "failed", reason: "nothing was heard", durationMs };
  }

  const transcriptionMs = transcribed?.ms ?? 0;
  const second = await dictate("reserve", first.transcription);
  return {
    type: "ran",
    input: result.rawText,
    audio:
      audio === null || transcribed === undefined
        ? null
        : {
            durationMs: audio.durationMs,
            model: transcribed.model,
            tries: transcribed.tries,
          },
    default: modelRun(first, transcriptionMs),
    reserve: modelRun(second, transcriptionMs),
  };
}

interface Dictation {
  result: DictationResult;
  /** What the core got as the answer to the transcription. */
  transcription: HttpResult | null;
  /** What Groq was asked, if it was. */
  transcribed: Exchange | undefined;
  cleaned: Exchange | undefined;
}

function modelRun(
  { result, cleaned }: Dictation,
  transcriptionMs: number,
): ModelRun {
  if (cleaned === undefined) throw new Error("The core asked for no Limpeza");
  const { model, tries, outcome, ms } = cleaned;
  const latencyMs = transcriptionMs + ms;
  if (result.type === "text" && result.cleaned) {
    const cleanup = { type: "cleaned", text: result.text } as const;
    return { model, tries, cleanup, latencyMs };
  }
  const reason = outcome === "HTTP 200" ? "no complete text" : outcome;
  return {
    model,
    tries,
    cleanup: { type: "failed", reason },
    latencyMs: outcome === "timeout" ? latencyMs : null,
  };
}

/** The models file without reserves, and with one of the models of the Limpeza. */
function withoutReserves(
  { transcription, cleanup }: ModelsFile,
  choice: Choice,
): ModelsFile {
  const inBothRoles = <Model>(model: Model) => ({
    default: model,
    reserve: model,
  });
  return {
    transcription: inBothRoles(transcription.default),
    cleanup: inBothRoles(cleanup[choice]),
  };
}

/**
 * Asks Groq once for each step of a dictation. When a model fails, the core
 * asks its reserve, which here is the same model: it gets the same answer, so
 * that no request is repeated and each text and time come from one answer.
 */
class OncePerStep implements HttpPort {
  /** The answer of the transcription. Given from the start, Groq is not asked. */
  transcription: HttpResult | null;
  #cleanup: HttpResult | null = null;
  readonly #http: HttpPort;

  constructor(http: HttpPort, transcription: HttpResult | null) {
    this.#http = http;
    this.transcription = transcription;
  }

  async send(request: HttpRequest): Promise<HttpResult> {
    return isTranscription(request)
      ? (this.transcription ??= await this.#http.send(request))
      : (this.#cleanup ??= await this.#http.send(request));
  }
}

/** What Groq would answer to an audio with this text. */
export function transcriptionOf({
  text,
  language,
}: {
  text: string;
  language: string;
}): HttpResult {
  return {
    type: "response",
    status: 200,
    headers: {},
    body: JSON.stringify({ text, language: languageOfTag(language) }),
  };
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
