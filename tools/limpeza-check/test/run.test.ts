import { readFileSync } from "node:fs";
import { parseModels } from "@openmic/core";
import { expect, test } from "vitest";
import { parseCases } from "../src/cases.ts";
import { runCheck, transcriptionOf, type Audio } from "../src/run.ts";
import { fakeGroq, limited, type Answer, type Call } from "./fakes.ts";

const models = parseModels(
  JSON.parse(
    readFileSync(new URL("../../../models.v1.json", import.meta.url), "utf8"),
  ),
);
const DEFAULT = models.cleanup.default.model;
const RESERVE = models.cleanup.reserve.model;

const base = {
  category: "hesitation",
  language: "pt",
  critical: false,
  watch: "The hesitations go.",
};
const textCase = { ...base, id: "de-texto", text: "é tipo isso" };
const audioCase = { ...base, id: "de-audio", script: "É, tipo, isso." };

const cleaned = (content: string) =>
  Response.json({ choices: [{ message: { content }, finish_reason: "stop" }] });

const isAudio = ({ url }: Call) => url.endsWith("/audio/transcriptions");

/** Transcribes everything as "é o áudio" and cleans with the model's name. */
const works: Answer = (call) =>
  isAudio(call)
    ? Response.json({ text: "é o áudio" })
    : cleaned(`limpo por ${String(call.body["model"])}`);

const audio: Audio = { ref: "de-audio.m4a", durationMs: 6000 };

async function run(
  answer: Answer,
  values: unknown[] = [textCase],
  findAudio: (id: string) => Promise<Audio | null> = () =>
    Promise.resolve(audio),
) {
  const fake = fakeGroq(answer, (call) => (isAudio(call) ? 500 : 300));
  const report = await runCheck(parseCases(values), models, {
    ...fake.options,
    findAudio,
  });
  return { ...fake, report, result: report.cases[0]?.result };
}

test("a text goes through the Limpeza of each model, without a transcription", async () => {
  const { result, calls, report } = await run(works);

  expect(result).toEqual({
    type: "ran",
    input: "é tipo isso",
    audio: null,
    default: {
      model: DEFAULT,
      tries: 1,
      cleanup: { type: "cleaned", text: `limpo por ${DEFAULT}` },
      latencyMs: 300,
    },
    reserve: {
      model: RESERVE,
      tries: 1,
      cleanup: { type: "cleaned", text: `limpo por ${RESERVE}` },
      latencyMs: 300,
    },
  });
  expect(calls.map(({ body }) => body["model"])).toEqual([DEFAULT, RESERVE]);
  expect(report.requests).toBe(2);
});

test("the transcription of a text has the name of its language, as Groq gives it", () => {
  expect(transcriptionOf({ text: "é isso", language: "pt-BR" })).toEqual({
    type: "response",
    status: 200,
    headers: {},
    body: JSON.stringify({ text: "é isso", language: "portuguese" }),
  });
});

test("each model gets its own prompt and parameters, and the language of the case", async () => {
  const { calls } = await run(works, [{ ...textCase, language: "en" }]);

  expect(calls[1]?.body).toMatchObject({
    ...models.cleanup.reserve.parameters,
    messages: [
      { content: `${models.cleanup.reserve.prompt}\n\nIdioma do ditado: en.` },
      { content: "<ditado>é tipo isso</ditado>" },
    ],
  });
});

test("the Termos of the case are the Dicionário of its dictations", async () => {
  const { calls } = await run(works, [
    { ...audioCase, terms: ["Kaelith", "OpenMic"] },
    { ...audioCase, id: "outro-audio" },
  ]);

  expect(calls[0]?.body["prompt"]).toBe("OpenMic, Kaelith");
  const spellings = calls.map(({ body }) =>
    JSON.stringify(body).includes("Kaelith"),
  );
  // The transcription and both models, and nothing of the next case.
  expect(spellings).toEqual([true, true, true, false, false, false]);
});

test("a Termo that the core refuses stops the run", async () => {
  await expect(
    run(works, [{ ...textCase, terms: ["Kaelith", "kaelith"] }]),
  ).rejects.toThrow("Case de-texto: the core refused the Termo kaelith");
});

test("an audio is transcribed once, and its time counts for both models", async () => {
  const { result, calls } = await run(works, [audioCase]);

  expect(calls.map(({ body }) => body["model"])).toEqual([
    models.transcription.default.model,
    DEFAULT,
    RESERVE,
  ]);
  expect(result).toMatchObject({
    type: "ran",
    input: "é o áudio",
    audio: {
      durationMs: 6000,
      model: models.transcription.default.model,
      tries: 1,
    },
    default: { latencyMs: 800 },
    reserve: { latencyMs: 800 },
  });
});

test("a missing audio is skipped with a warning, and the others go on", async () => {
  const { report, log } = await run(works, [audioCase, textCase], () =>
    Promise.resolve(null),
  );

  expect(report.cases.map(({ result }) => result.type)).toEqual([
    "skipped",
    "ran",
  ]);
  expect(log.join("\n")).toMatch(/de-audio.*skipped/);
});

test("an audio that cannot be read fails alone, before any request", async () => {
  const { report, calls } = await run(works, [audioCase, textCase], () =>
    Promise.reject(new Error("no duration")),
  );

  expect(report.cases[0]?.result).toEqual({
    type: "failed",
    reason: "the audio could not be read",
    durationMs: null,
  });
  expect(calls).toHaveLength(2);
});

test("an audio of unknown length runs all the same, with a warning", async () => {
  const { result, log } = await run(works, [audioCase], () =>
    Promise.resolve({ ...audio, durationMs: null }),
  );

  expect(result).toMatchObject({
    type: "ran",
    audio: { durationMs: null },
    default: { cleanup: { type: "cleaned" } },
  });
  expect(log.join("\n")).toMatch(/warning.*how long/);
});

test("a model that fails is asked once, and no other takes its place", async () => {
  const transcription = await run(
    () => new Response("", { status: 503 }),
    [audioCase],
  );
  expect(transcription.calls.map(({ body }) => body["model"])).toEqual([
    models.transcription.default.model,
  ]);

  const limpeza = await run((call) =>
    call.body["model"] === DEFAULT
      ? new Response("", { status: 503 })
      : works(call),
  );
  expect(limpeza.calls.map(({ body }) => body["model"])).toEqual([
    DEFAULT,
    RESERVE,
  ]);
  expect(limpeza.result).toMatchObject({
    default: { model: DEFAULT, cleanup: { reason: "HTTP 503" } },
    reserve: { model: RESERVE, cleanup: { type: "cleaned" } },
  });
});

test("a model that is always at its limit gets only the tries of the command", async () => {
  const { calls, result } = await run((call) =>
    call.body["model"] === DEFAULT ? limited("1") : works(call),
  );
  expect(calls.map(({ body }) => body["model"])).toEqual([
    ...Array<string>(4).fill(DEFAULT),
    RESERVE,
  ]);
  expect(result).toMatchObject({
    default: { cleanup: { reason: "HTTP 429" }, tries: 4, latencyMs: null },
  });
});

test("a failed transcription fails the case, without asking for the reserve", async () => {
  const { result, calls } = await run(
    () => new Response("", { status: 503 }),
    [audioCase],
  );

  expect(result).toEqual({
    type: "failed",
    reason: "transcription: HTTP 503",
    durationMs: 6000,
  });
  expect(calls.every(isAudio)).toBe(true);
});

test("a failed Limpeza of one model does not take the text of the other", async () => {
  const { result } = await run((call) =>
    call.body["model"] === DEFAULT ? limited("3600") : works(call),
  );

  expect(result).toMatchObject({
    default: {
      cleanup: { type: "failed", reason: "HTTP 429" },
      latencyMs: null,
    },
    reserve: { cleanup: { text: `limpo por ${RESERVE}` } },
  });
});

test("a model marked as offline in one case is asked again in the next", async () => {
  const gone = { error: { code: "model_not_found" } };
  const { report, calls } = await run(
    (call) =>
      call.body["model"] === DEFAULT
        ? Response.json(gone, { status: 404 })
        : works(call),
    [textCase, { ...textCase, id: "outro-texto" }],
  );

  const perCase = [DEFAULT, RESERVE];
  expect(calls.map(({ body }) => body["model"])).toEqual([
    ...perCase,
    ...perCase,
  ]);
  expect(report.cases.map(({ result }) => result)).toMatchObject(
    Array(2).fill({
      default: { cleanup: { type: "failed", reason: "HTTP 404" } },
      reserve: { cleanup: { text: `limpo por ${RESERVE}` } },
    }),
  );
});

test("a Limpeza that takes too long has a latency, because the user waited", async () => {
  const { result } = await run(
    (call) =>
      isAudio(call) ? works(call) : new DOMException("late", "TimeoutError"),
    [audioCase],
  );
  expect(result).toMatchObject({
    default: { cleanup: { type: "failed", reason: "timeout" }, latencyMs: 800 },
  });
});

test("an answer without a complete text is a failure too", async () => {
  const { result } = await run(() => Response.json({ choices: [] }));
  expect(result).toMatchObject({
    default: { cleanup: { type: "failed", reason: "no complete text" } },
  });
});

test("an audio where nothing is heard has nothing to clean", async () => {
  const { result, calls } = await run(
    () => Response.json({ text: " " }),
    [audioCase],
  );
  expect(result).toEqual({
    type: "failed",
    reason: "nothing was heard",
    durationMs: 6000,
  });
  expect(calls).toHaveLength(1);
});

test("stops at once when Groq refuses the key", async () => {
  await expect(
    run(() => new Response("", { status: 401 }), [textCase, audioCase]),
  ).rejects.toThrow("Groq refused the key");
});
