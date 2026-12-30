import { expect, test, vi } from "vitest";
import { createCore, DictationCancelled } from "../src/index";
import { EMBEDDED_FINGERPRINT } from "../src/models";
import { FakeClock, FakeHttp, FakeStorage, FakeSystem } from "./fakes";

const heard = {
  type: "response",
  status: 200,
  headers: {},
  body: { text: "oi" },
} as const;
const withoutModel = {
  type: "response",
  status: 404,
  headers: {},
  body: { error: { code: "model_not_found" } },
} as const;

const busy = { type: "response", status: 503, headers: {}, body: {} } as const;

const NOW = "2026-01-02T03:04:05.000Z";

const modelsReadAt = (readAt: number | null) => ({
  "models-file": {
    version: 1,
    data: { file: null, readAt, embedded: EMBEDDED_FINGERPRINT },
  },
});

/** The recording never leaves this device after the user gave up on it. */
test.each(["models-file", "model-status", "dictionary", "settings"])(
  "a Ditado cancelled while the core reads %s sends no audio",
  async (name) => {
    const clock = new FakeClock(NOW);
    const http = new FakeHttp([], clock);
    const storage = new FakeStorage(modelsReadAt(Date.parse(NOW)));
    const cancellation = { cancelled: false };
    const read = storage.read.bind(storage);
    storage.read = (document) => {
      cancellation.cancelled ||= document === name;
      return read(document);
    };
    const system = new FakeSystem("pt-BR");
    const core = createCore({ http, storage, clock, system });
    const recording = { audioRef: "recording-7", durationMs: 4200 };
    await expect(
      core.processDictation(recording, cancellation),
    ).rejects.toBeInstanceOf(DictationCancelled);
    expect(cancellation.cancelled).toBe(true);
    expect(http.requests).toEqual([]);
  },
);

/**
 * A Ditado that the user cancels while Groq answers the given request. The
 * models file was already read, unless the test says otherwise.
 */
async function cancelledAt(
  request: number,
  readAt: number | null = Date.parse(NOW),
  languages = ["pt"],
  answers: ConstructorParameters<typeof FakeHttp>[0] = [
    heard,
    withoutModel,
    withoutModel,
  ],
) {
  const clock = new FakeClock(NOW);
  const http = new FakeHttp(answers, clock);
  const storage = new FakeStorage(modelsReadAt(readAt));
  const cancellation = { cancelled: false };
  const core = createCore({
    http: {
      send: (sent) => {
        const answer = http.send(sent);
        cancellation.cancelled = http.requests.length >= request;
        return answer;
      },
    },
    storage,
    clock,
    system: new FakeSystem("pt-BR"),
  });
  await core.changeSettings({ languages });
  const result = core.processDictation(
    { audioRef: "recording-7", durationMs: 4200 },
    cancellation,
  );
  await expect(result).rejects.toBeInstanceOf(DictationCancelled);
  return { http, storage };
}

test("a Ditado cancelled during the transcription has no Limpeza", async () => {
  const { http } = await cancelledAt(1);
  expect(http.requests).toHaveLength(1);
});

test("a Ditado cancelled during a request that fails does not ask the reserve", async () => {
  const now = Date.parse(NOW);
  const { http } = await cancelledAt(1, now, ["pt"], [busy, heard]);
  expect(http.requests).toHaveLength(1);
  const during = await cancelledAt(2, now, ["pt"], [heard, busy, heard]);
  expect(during.http.requests).toHaveLength(2);
});

test("a Ditado cancelled during the detection of the language is not transcribed again", async () => {
  const now = Date.parse(NOW);
  // The answer has no language, so the main one would be asked for.
  const { http } = await cancelledAt(1, now, ["pt", "en"]);
  expect(http.requests).toHaveLength(1);
});

test("a Ditado cancelled during the Limpeza does not use up the notice of the day", async () => {
  // Both models of the Limpeza are gone, which has a notice.
  const during = await cancelledAt(3);
  expect(Object.keys(during.storage.written)).not.toContain("cleanup-notice");
});

test("a cancelled Ditado also reads the models file", async () => {
  const { http } = await cancelledAt(1, null);
  await vi.waitFor(() => {
    expect(http.requests.map(({ method }) => method)).toEqual(["POST", "GET"]);
  });
});
