import { expect, test } from "vitest";
import { createCore, type HttpRequest, type JsonValue } from "../src/index";
import { FakeClock, FakeStorage, FakeSystem } from "./fakes";

/** What Groq gives of an audio, and what the platform says of it. */
interface Heard {
  text: string;
  /** The `avg_logprob` of each segment. Null for an answer without segments. */
  logprobs: JsonValue[] | null;
  durationMs?: number;
  /** Null for a platform that does not say. */
  quiet?: boolean | null;
}

/** A Ditado of a silence, in which Whisper invents a short text. */
const silence: Heard = { text: " E aí?", logprobs: [-0.89], quiet: true };

/** Dictates, without a Limpeza, and gives what came of it. */
async function dictate({ text, logprobs, durationMs = 4000, quiet }: Heard) {
  const requests: HttpRequest[] = [];
  const body = {
    text,
    ...(logprobs && {
      segments: logprobs.map((avg_logprob) => ({
        avg_logprob,
        no_speech_prob: 0,
      })),
    }),
  };
  const core = createCore({
    http: {
      send: (request) => {
        requests.push(request);
        return Promise.resolve(
          request.url.endsWith("/transcriptions")
            ? {
                type: "response",
                status: 200,
                headers: {},
                body: JSON.stringify(body),
              }
            : { type: "timeout" },
        );
      },
    },
    storage: new FakeStorage({}),
    clock: new FakeClock("2026-01-02T03:04:05.000Z"),
    system: new FakeSystem("pt-BR"),
  });
  const result = await core.processDictation({
    audioRef: "recording-7",
    durationMs,
    ...(typeof quiet === "boolean" && { quiet }),
  });
  const speech = requests.find(({ url }) => url.endsWith("/transcriptions"));
  return {
    text: result.type === "text" ? result.rawText : result.type,
    history: await core.history(),
    hasCleanup: requests.some(({ url }) => url.endsWith("/completions")),
    parts: speech?.body?.type === "multipart" ? speech.body.parts : [],
  };
}

test("of a quiet recording, a sparse text of which Groq is unsure was not heard", async () => {
  const { text, history, hasCleanup } = await dictate(silence);
  expect(text).toBe("");
  expect(history).toEqual([]);
  expect(hasCleanup).toBe(false);
});

test.each<[string, Partial<Heard>]>([
  ["the platform does not say that it is quiet", { quiet: null }],
  ["the platform says that it is not quiet", { quiet: false }],
  ["Groq is sure, as of a short word", { logprobs: [-0.4] }],
  ["Groq is sure of the rest of it", { logprobs: [-0.6, -0.1] }],
  ["it has 5 characters in a second", { durationMs: 1000 }],
  ["Groq gives no segments", { logprobs: null }],
  ["Groq gives an empty list of them", { logprobs: [] }],
  ["Groq gives them without the number", { logprobs: [null, -0.9] }],
])("a text is heard when %s", async (_, difference) => {
  const { text, history } = await dictate({ ...silence, ...difference });
  expect(text).toBe("E aí?");
  expect(history).toHaveLength(1);
});

// Measured on a phone, with the length of the text and of the recording.
test.each([
  [2, 3750, -0.89],
  [5, 4750, -0.84],
  [2, 6650, -0.97],
  [19, 5900, -0.46],
  [5, 4150, -0.9],
])(
  "a silence with %d characters in %d ms, at %d, is one",
  async (length, durationMs, logprob) => {
    const text = "a".repeat(length);
    const heard = { text, durationMs, logprobs: [logprob], quiet: true };
    expect((await dictate(heard)).text).toBe("");
  },
);

test.each([
  [119, 7450, -0.47],
  [126, 9300, -0.27],
  [139, 9800, -0.42],
  [125, 9250, -0.27],
  [106, 9800, -0.45],
])(
  "a whisper with %d characters in %d ms, at %d, is heard",
  async (length, durationMs, logprob) => {
    const text = "a".repeat(length);
    const heard = {
      text,
      durationMs,
      logprobs: [logprob, logprob],
      quiet: true,
    };
    expect((await dictate(heard)).text).toBe(text);
  },
);

test("Groq is only asked for how sure it is of a quiet recording", async () => {
  const format = { name: "response_format", value: "verbose_json" };
  const language = { name: "language", value: "pt" };
  const { parts } = await dictate(silence);
  expect(parts).toContainEqual(format);
  expect(parts).toContainEqual(language);
  for (const quiet of [false, null]) {
    const { parts } = await dictate({ ...silence, quiet });
    expect(parts).not.toContainEqual(format);
    expect(parts).toContainEqual(language);
  }
});
