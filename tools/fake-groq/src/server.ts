import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

/** The error of Groq for each status that can be chosen. */
const ERRORS = {
  "401": "invalid_api_key",
  "429": "rate_limit_exceeded",
  "500": "internal_server_error",
};
const TYPES = ["text", "no-speech", "slow", ...Object.keys(ERRORS)];

/** What every request gets, until another one is chosen. */
interface Answer {
  type: string;
  /** What was said. Null for an invented text, with a number of its own. */
  text: string | null;
  /** Of the 429, in seconds. */
  retryAfter: number;
  /** How long the slow one takes. */
  seconds: number;
}

interface State {
  answer: Answer;
  /** How many were transcribed. */
  dictations: number;
}

export const CHOICES = `The answers: ${TYPES.join(", ")}.
  type=text&text=<what was said>
  type=slow&seconds=<5 unless given; the app gives up after 15>
  type=429&retry-after=<130 seconds unless given>`;

/** Null if there is no such answer. */
function answerOf(query: string): Answer | null {
  const chosen = new URLSearchParams(query);
  const type = chosen.get("type") ?? "";
  const retryAfter = Number(chosen.get("retry-after") ?? 130);
  const seconds = Number(chosen.get("seconds") ?? 5);
  if (!TYPES.includes(type) || !(retryAfter >= 0) || !(seconds >= 0)) {
    return null;
  }
  return { type, text: chosen.get("text"), retryAfter, seconds };
}

export interface FakeGroq {
  port: number;
  address: string;
  close: () => Promise<void>;
}

/**
 * Answers as Groq does, without looking at what was said. `GET /answer?type=…`
 * changes the answer while it runs.
 *
 * It listens to this computer only, which the emulator reaches as 10.0.2.2.
 */
export async function startFakeGroq(
  port: number,
  /** Never gets a header, a query or a body: they have the key and the audio. */
  log: (line: string) => void,
  first = "type=text",
): Promise<FakeGroq> {
  const answer = answerOf(first);
  if (!answer) throw new Error(CHOICES);
  const state: State = { answer, dictations: 0 };

  const server = createServer((request, response) => {
    void handle(request, response, state, log);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const listening = server.address() as AddressInfo;
  return {
    port: listening.port,
    address: listening.address,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}

async function handle(
  request: IncomingMessage,
  response: ServerResponse,
  state: State,
  log: (line: string) => void,
): Promise<void> {
  // Only counted, and not kept.
  let bytes = 0;
  request.on("data", (piece: Buffer) => (bytes += piece.length));
  await new Promise((resolve) => request.once("close", resolve));
  // The app cancelled it.
  if (!request.complete) return;

  const [path = "", query = ""] = (request.url ?? "").split("?");
  if (path === "/answer") {
    const chosen = answerOf(query);
    if (chosen) {
      state.answer = chosen;
      log(`The answer is now: ${chosen.type}`);
    }
    response.statusCode = chosen ? 200 : 400;
    response.end(`${chosen ? chosen.type : CHOICES}\n`);
    return;
  }

  const { type, seconds, retryAfter } = state.answer;
  const { status, body } = replyTo(path, request.headers, state);
  if (type === "slow") await sleep(seconds * 1000);
  log(
    `${request.method ?? ""} ${path}, ${String(bytes)} bytes: ${String(status)}`,
  );
  response.writeHead(status, {
    "content-type": "application/json",
    ...(status === 429 && { "retry-after": String(retryAfter) }),
  });
  response.end(JSON.stringify(body));
}

function replyTo(
  path: string,
  { authorization }: IncomingHttpHeaders,
  state: State,
): { status: number; body: unknown } {
  const { type, text } = state.answer;
  if (!authorization) return refusal("401");
  if (isError(type)) return refusal(type);
  switch (path) {
    case "/openai/v1/models":
      return { status: 200, body: { data: [] } };
    case "/openai/v1/audio/transcriptions": {
      state.dictations++;
      const invented = `hum teste girassol número ${String(state.dictations)}`;
      return {
        status: 200,
        body: {
          text: type === "no-speech" ? "" : (text ?? invented),
          language: "Portuguese",
          segments: [{ avg_logprob: -0.1 }],
        },
      };
    }
    case "/openai/v1/chat/completions": {
      const clean = `Teste girassol número ${String(state.dictations)}.`;
      return {
        status: 200,
        body: {
          choices: [
            { message: { content: text ?? clean }, finish_reason: "stop" },
          ],
        },
      };
    }
    default:
      return refusal("404");
  }
}

function isError(type: string): type is keyof typeof ERRORS {
  return type in ERRORS;
}

function refusal(status: keyof typeof ERRORS | "404") {
  const code = status === "404" ? "unknown_url" : ERRORS[status];
  return {
    status: Number(status),
    body: { error: { message: "The fake Groq", type: "fake", code } },
  };
}
