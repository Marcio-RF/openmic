import { describe, expect, test, vi } from "vitest";
import {
  createCore,
  DictationCancelled,
  type Diagnosis,
  type DictationDiagnosis,
  type HttpResult,
  type JsonValue,
  type ModelsFileRead,
  type OnDiagnosis,
  type StepDiagnosis,
  type StoragePort,
  type TryFailure,
} from "../src/index";
import { EMBEDDED_FINGERPRINT, EMBEDDED_MODELS } from "../src/models";
import {
  FakeClock,
  FakeHttp,
  FakeStorage,
  FakeSystem,
  type ScheduledHttpResult,
} from "./fakes";

const NOW = "2026-01-02T03:04:05.000Z";
const recording = { audioRef: "recording-7", durationMs: 4200 };
const { transcription, cleanup } = EMBEDDED_MODELS;

const response = (
  status: number,
  body: JsonValue,
  headers: Record<string, string> = {},
): ScheduledHttpResult => ({ type: "response", status, headers, body });
const cleaned = (content: JsonValue, finish_reason = "stop") =>
  response(200, { choices: [{ message: { content }, finish_reason }] });
const heard = response(200, { text: "oi" });

const gone = response(404, { error: { code: "model_not_found" } });
const busy = response(429, "", { "retry-after": "20" });

/** A core with these answers, and all that it told. */
function diagnosed(
  answers: ScheduledHttpResult[],
  {
    storage = new FakeStorage({}),
    onDiagnosis,
  }: { storage?: StoragePort; onDiagnosis?: OnDiagnosis } = {},
) {
  const clock = new FakeClock(NOW);
  const http = new FakeHttp(answers, clock);
  const told: Diagnosis[] = [];
  const core = createCore(
    { http, storage, clock, system: new FakeSystem("pt-BR") },
    undefined,
    (diagnosis) => {
      told.push(diagnosis);
      return onDiagnosis?.(diagnosis);
    },
  );
  const dictations = () =>
    told.flatMap((each) => (each.type === "dictation" ? [each.dictation] : []));
  return { http, clock, core, told, dictations };
}

/** What is told of a Ditado with these answers, also of one that rejects. */
async function dictationWith(
  answers: ScheduledHttpResult[],
  options?: Parameters<typeof diagnosed>[1],
): Promise<DictationDiagnosis | undefined> {
  const { core, dictations } = diagnosed(
    [...answers, { type: "network-error" }],
    options,
  );
  await core.processDictation(recording).catch(() => undefined);
  expect(dictations()).toHaveLength(1);
  return dictations()[0];
}

const answeredByDefault = (model: string): StepDiagnosis => ({
  type: "run",
  defaultSkipped: null,
  failures: [],
  answeredBy: { model, role: "default" },
});

const steps = [
  {
    step: "transcription",
    before: [],
    choices: transcription,
    served: heard,
  },
  {
    step: "cleanup",
    before: [heard],
    choices: cleanup,
    served: cleaned("Oi."),
  },
] as const;

describe("the diagnosis of a Ditado", () => {
  test("says that the default models answered", async () => {
    expect(await dictationWith([heard, cleaned("Oi.")])).toEqual({
      transcription: answeredByDefault(transcription.default.model),
      cleanup: answeredByDefault(cleanup.default.model),
    });
  });

  test("a second transcription, in the main language, that fails served nothing", async () => {
    const storage = new FakeStorage({});
    await diagnosed([], { storage }).core.changeSettings({
      languages: ["pt", "en"],
    });
    const told = await dictationWith([heard, { type: "timeout" }], { storage });
    const { model } = transcription.default;
    expect(told?.transcription).toEqual({
      type: "run",
      defaultSkipped: null,
      failures: [{ model, role: "default", failure: { type: "timeout" } }],
      answeredBy: null,
    });
  });

  describe.each(steps)("in the $step", ({ step, before, choices, served }) => {
    const byDefault = { model: choices.default.model, role: "default" };
    const byReserve = { model: choices.reserve.model, role: "reserve" };

    test("says why the default model failed when the reserve answered", async () => {
      const told = await dictationWith([
        ...before,
        response(503, "down"),
        served,
      ]);
      expect(told?.[step]).toEqual({
        type: "run",
        defaultSkipped: null,
        failures: [{ ...byDefault, failure: { type: "status", status: 503 } }],
        answeredBy: byReserve,
      });
    });

    test("says why both models failed, in order", async () => {
      const told = await dictationWith([
        ...before,
        gone,
        { type: "not-sent", error: "vault" },
      ]);
      expect(told?.[step]).toEqual({
        type: "run",
        defaultSkipped: null,
        failures: [
          { ...byDefault, failure: { type: "status", status: 404 } },
          { ...byReserve, failure: { type: "not-sent" } },
        ],
        answeredBy: null,
      });
    });

    test.each<{ failure: TryFailure; answer: ScheduledHttpResult }>([
      { failure: { type: "timeout" }, answer: { type: "timeout" } },
      { failure: { type: "network-error" }, answer: { type: "network-error" } },
      { failure: { type: "no-key" }, answer: { type: "no-key" } },
      {
        failure: { type: "not-sent" },
        answer: { type: "not-sent", error: "invalidRequest" },
      },
      { failure: { type: "status", status: 401 }, answer: response(401, "") },
      { failure: { type: "unusable" }, answer: response(200, "not JSON {") },
      { failure: { type: "unusable" }, answer: response(200, {}) },
    ])("tells the failure $failure after $answer", async (example) => {
      const told = await dictationWith([...before, example.answer]);
      expect(told?.[step]).toEqual({
        type: "run",
        defaultSkipped: null,
        failures: [{ ...byDefault, failure: example.failure }],
        answeredBy: null,
      });
    });
  });

  const skipped = (step: "transcription" | "cleanup", because: string) => {
    const { default: preferred, reserve } = EMBEDDED_MODELS[step];
    return {
      type: "run",
      defaultSkipped: { model: preferred.model, because },
      failures: [],
      answeredBy: { model: reserve.model, role: "reserve" },
    };
  };
  const storedStatus = (offline: string[], limited: string | null) =>
    new FakeStorage({
      "model-status": {
        version: 2,
        data: {
          offline: offline.map((model) => ({
            model,
            markedAt: Date.parse(NOW),
          })),
          cleanupLimit: limited && {
            model: limited,
            until: Date.parse(NOW) + 1_000,
          },
        },
      },
    });

  test("says that the reserve was asked because the default model is offline", async () => {
    const storage = storedStatus(
      [transcription.default.model, cleanup.default.model],
      null,
    );
    expect(await dictationWith([heard, cleaned("Oi.")], { storage })).toEqual({
      transcription: skipped("transcription", "offline"),
      cleanup: skipped("cleanup", "offline"),
    });
  });

  test("says that the reserve was asked because the default model is at its limit", async () => {
    const storage = storedStatus([], cleanup.default.model);
    const told = await dictationWith([heard, cleaned("Oi.")], { storage });
    expect(told?.cleanup).toEqual(skipped("cleanup", "limit"));
  });

  test("a model that is offline and at its limit counts as offline", async () => {
    const { model } = cleanup.default;
    const storage = storedStatus([model], model);
    const told = await dictationWith([heard, cleaned("Oi.")], { storage });
    expect(told?.cleanup).toEqual(skipped("cleanup", "offline"));
  });

  test("the limit that a Ditado finds out is why the next one skips the model", async () => {
    const { core, dictations } = diagnosed([
      heard,
      busy,
      cleaned("Oi."),
      { type: "network-error" },
      heard,
      cleaned("Oi."),
      { type: "network-error" },
    ]);
    await core.processDictation(recording);
    await core.processDictation(recording);
    expect(dictations().map((each) => each.cleanup)).toMatchObject([
      { defaultSkipped: null, failures: [{ failure: { status: 429 } }] },
      skipped("cleanup", "limit"),
    ]);
  });

  test.each([
    { problem: "empty", answer: cleaned("  ") },
    { problem: "cut short", answer: cleaned("Oi", "length") },
  ])("an answer of the Limpeza that is $problem does not serve", async (it) => {
    const told = await dictationWith([heard, it.answer]);
    expect(told?.cleanup).toMatchObject({
      failures: [{ failure: { type: "unusable" } }],
      answeredBy: null,
    });
  });

  test.each([
    { after: "a transcription that failed", answer: response(401, "") },
    { after: "an empty text", answer: response(200, { text: " " }) },
  ])("the Limpeza does not run after $after", async ({ answer }) => {
    const told = await dictationWith([answer]);
    expect(told?.transcription.type).toBe("run");
    expect(told?.cleanup).toEqual({ type: "not-run" });
  });

  test("the Limpeza does not run in a Ditado cancelled during the transcription", async () => {
    const { core, dictations } = diagnosed([heard, { type: "network-error" }]);
    // It is asked before and after the request.
    let asked = 0;
    const cancellation = {
      get cancelled() {
        return ++asked > 1;
      },
    };
    await expect(
      core.processDictation(recording, cancellation),
    ).rejects.toBeInstanceOf(DictationCancelled);
    expect(dictations()).toEqual([
      {
        transcription: answeredByDefault(transcription.default.model),
        cleanup: { type: "not-run" },
      },
    ]);
  });

  test("nothing runs in a Ditado cancelled before the first request", async () => {
    const { core, dictations } = diagnosed([{ type: "network-error" }]);
    await expect(
      core.processDictation(recording, { cancelled: true }),
    ).rejects.toBeInstanceOf(DictationCancelled);
    expect(dictations()).toEqual([
      { transcription: { type: "not-run" }, cleanup: { type: "not-run" } },
    ]);
  });

  test("the late end of an older Ditado is not told after a newer one", async () => {
    const waiting: ((result: HttpResult) => void)[] = [];
    const told: Diagnosis[] = [];
    const core = createCore(
      {
        http: { send: () => new Promise((resolve) => waiting.push(resolve)) },
        storage: new FakeStorage({}),
        clock: new FakeClock(NOW),
        system: new FakeSystem("pt-BR"),
      },
      EMBEDDED_MODELS,
      (diagnosis) => {
        told.push(diagnosis);
      },
    );
    const failures = () =>
      told.map((each) =>
        each.type === "dictation" && each.dictation.transcription.type === "run"
          ? each.dictation.transcription.failures[0]?.failure.type
          : null,
      );
    const older = core.processDictation(recording);
    const newer = core.processDictation(recording);
    await vi.waitFor(() => {
      expect(waiting).toHaveLength(2);
    });
    waiting[1]?.({ type: "no-key" });
    await newer;
    expect(failures()).toEqual(["no-key"]);
    waiting[0]?.({ type: "timeout" });
    await older;
    expect(failures()).toEqual(["no-key"]);
  });
});

describe("the diagnosis of the models file", () => {
  const now = Date.parse(NOW);
  const file = EMBEDDED_MODELS as unknown as JsonValue;
  /** What an earlier start of the app left. */
  const left = (data: { file: JsonValue; readAt: number | null }) =>
    new FakeStorage({
      "models-file": {
        version: 1,
        data: { ...data, embedded: EMBEDDED_FINGERPRINT },
      },
    });
  const modelsFiles = (told: Diagnosis[]) =>
    told.flatMap((each) =>
      each.type === "models-file" ? [each.modelsFile] : [],
    );

  test.each<{
    outcome: ModelsFileRead;
    answer: ScheduledHttpResult;
    inUse?: "stored";
  }>([
    {
      outcome: { type: "valid" },
      answer: response(200, file),
      inUse: "stored",
    },
    { outcome: { type: "invalid" }, answer: response(200, {}) },
    { outcome: { type: "invalid" }, answer: response(200, "not JSON {") },
    { outcome: { type: "status", status: 404 }, answer: response(404, "") },
    { outcome: { type: "network-error" }, answer: { type: "network-error" } },
    { outcome: { type: "timeout" }, answer: { type: "timeout" } },
    {
      outcome: { type: "not-sent" },
      answer: { type: "not-sent", error: "invalidRequest" },
    },
  ])(
    "tells the read $outcome after $answer",
    async ({ outcome, answer, inUse = "embedded" }) => {
      const { core, told } = diagnosed([{ ...answer, tookMs: 250 }]);
      await core.refreshModels();
      expect(modelsFiles(told)).toEqual([
        { inUse: "embedded", lastRead: null },
        { inUse, lastRead: { at: now + 250, outcome } },
      ]);
    },
  );

  test("an app that opens again has only the time of the last read", async () => {
    const readAt = now - 1_000;
    const withFile = diagnosed([], { storage: left({ file, readAt }) });
    await withFile.core.refreshModels();
    expect(modelsFiles(withFile.told)).toEqual([
      { inUse: "stored", lastRead: { at: readAt, outcome: null } },
    ]);

    const without = diagnosed([], { storage: left({ file: null, readAt }) });
    await without.core.refreshModels();
    expect(modelsFiles(without.told)).toEqual([
      { inUse: "embedded", lastRead: { at: readAt, outcome: null } },
    ]);
  });

  test("a stored file that is not valid is not the one in use", async () => {
    const storage = left({ file: { transcription: {} }, readAt: now });
    const { core, told } = diagnosed([], { storage });
    await core.refreshModels();
    expect(modelsFiles(told)).toMatchObject([{ inUse: "embedded" }]);
  });

  test("the stored file stays in use after a read that fails", async () => {
    const storage = left({ file, readAt: now - 25 * 60 * 60_000 });
    const { core, told } = diagnosed([response(500, "")], { storage });
    await core.refreshModels();
    expect(modelsFiles(told).at(-1)).toEqual({
      inUse: "stored",
      lastRead: { at: now, outcome: { type: "status", status: 500 } },
    });
  });

  test("a read that was not due does not count", async () => {
    const { clock, core, told } = diagnosed([response(200, file)]);
    await core.refreshModels();
    const before = modelsFiles(told);
    clock.advance(60_000);
    await core.refreshModels();
    expect(modelsFiles(told)).toEqual(before);
  });

  test("a core with a fixed file has nothing to tell of it", async () => {
    const told: Diagnosis[] = [];
    const clock = new FakeClock(NOW);
    const core = createCore(
      {
        http: new FakeHttp([response(401, "")], clock),
        storage: new FakeStorage({}),
        clock,
        system: new FakeSystem("pt-BR"),
      },
      EMBEDDED_MODELS,
      (diagnosis) => {
        told.push(diagnosis);
      },
    );
    await core.refreshModels();
    await core.processDictation(recording);
    expect(told.map(({ type }) => type)).toEqual(["dictation"]);
  });
});

test("nothing of an answer, of the Ditado or of a prompt is told", async () => {
  const secret = "SECRET";
  const answers = [
    [
      response(404, {
        error: { code: "model_not_found", message: secret },
      }),
      response(200, { text: secret }),
      response(503, secret, { "x-secret": secret }),
      cleaned(secret),
      response(200, { transcription: secret }),
    ],
    [response(200, { text: secret }), response(200, `${secret} {`)],
    [response(200, secret), response(500, secret)],
  ];
  for (const each of answers) {
    const { core, told } = diagnosed(each);
    await core.processDictation(recording);
    await core.refreshModels();
    const all = JSON.stringify(told);
    expect(all).toContain(transcription.default.model);
    expect(all).not.toContain(secret);
    expect(all).not.toContain("recording-7");
    expect(all).not.toContain("ditado");
  }
});

test.each<{ problem: string; onDiagnosis: OnDiagnosis }>([
  {
    problem: "throws",
    onDiagnosis: () => {
      throw new Error("broken");
    },
  },
  {
    problem: "rejects",
    onDiagnosis: () => Promise.reject(new Error("broken")),
  },
  {
    problem: "never ends",
    onDiagnosis: () => new Promise(() => undefined),
  },
])(
  "a notice that $problem changes neither the Ditado nor the read of the file",
  async ({ onDiagnosis }) => {
    const file = response(200, EMBEDDED_MODELS as unknown as JsonValue);
    const outcomeWith = async (listener?: OnDiagnosis) => {
      const storage = new FakeStorage({});
      const { http, core } = diagnosed([gone, heard, cleaned("Oi."), file], {
        storage,
        ...(listener && { onDiagnosis: listener }),
      });
      const result = await core.processDictation(recording);
      await core.refreshModels();
      return { result, requests: http.requests, stored: storage.written };
    };
    const outcome = await outcomeWith(onDiagnosis);
    expect(outcome).toEqual(await outcomeWith());
    expect(outcome.result).toMatchObject({ text: "Oi." });
    expect(outcome.stored).toHaveProperty("models-file.data.file");
  },
);
