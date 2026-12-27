import type { GroqOptions } from "../src/groq.ts";

export const apiKey = "test-key";

export interface Call {
  url: string;
  authorization: string | null;
  redirect: string | undefined;
  /** The JSON of a Limpeza, or the fields of a transcription. */
  body: Record<string, unknown>;
}

export type Answer = (call: Call) => Response | Error;

/** Groq, with a clock that moves only while it answers or somebody sleeps. */
export function fakeGroq(answer: Answer, answerMs: (call: Call) => number) {
  const calls: Call[] = [];
  const startedAt: number[] = [];
  const waits: number[] = [];
  const log: string[] = [];
  let now = 0;
  const options: GroqOptions = {
    apiKey,
    now: () => now,
    sleep: (ms) => {
      waits.push(ms);
      now += ms;
      return Promise.resolve();
    },
    log: (line) => log.push(line),
    readAudio: (ref) =>
      Promise.resolve({ fileName: ref, bytes: new Uint8Array([1, 2, 3]) }),
    fetch: (url, init) => {
      const call: Call = {
        url,
        authorization: new Headers(init.headers).get("authorization"),
        redirect: init.redirect,
        body:
          init.body instanceof FormData
            ? Object.fromEntries(init.body)
            : (JSON.parse(init.body as string) as Record<string, unknown>),
      };
      calls.push(call);
      startedAt.push(now);
      now += answerMs(call);
      const result = answer(call);
      return result instanceof Error
        ? Promise.reject(result)
        : Promise.resolve(result);
    },
  };
  return { options, calls, startedAt, waits, log };
}

export function limited(retryAfter: string): Response {
  return Response.json(
    { error: { message: "limit of org_abc123" } },
    { status: 429, headers: { "retry-after": retryAfter } },
  );
}
