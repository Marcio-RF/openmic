import { expect, test, vi } from "vitest";
import {
  createCore,
  DictationCancelled,
  type JsonValue,
  type StoragePort,
} from "../src/index";
import {
  FakeClock,
  FakeHttp,
  FakeStorage,
  FakeSystem,
  type ScheduledHttpResult,
} from "./fakes";

const recording = { audioRef: "recording-7", durationMs: 4200 };
const response = (status: number, body: JsonValue): ScheduledHttpResult => ({
  type: "response",
  status,
  headers: {},
  body,
});
const gone = response(404, { error: { code: "model_not_found" } });
const heard = response(200, { text: "oi" });

/** A core that never read the models file, with these answers of Groq. */
function coreWith(
  answers: ScheduledHttpResult[],
  storage: StoragePort = new FakeStorage({}),
) {
  const clock = new FakeClock("2026-01-02T03:04:05.000Z");
  const http = new FakeHttp([...answers, { type: "network-error" }], clock);
  const system = new FakeSystem("pt-BR");
  return { http, core: createCore({ http, storage, clock, system }) };
}

test("a Ditado cancelled during a transcription that fails is cancelled, without the error", async () => {
  const { http, core } = coreWith([response(401, "")]);
  const cancellation = { cancelled: false };
  const send = http.send.bind(http);
  vi.spyOn(http, "send").mockImplementation((request) => {
    cancellation.cancelled = true;
    return send(request);
  });
  await expect(
    core.processDictation(recording, cancellation),
  ).rejects.toBeInstanceOf(DictationCancelled);
  expect(http.requests[0]?.method).toBe("POST");
});

// The default model of the transcription is gone, which is worth storing.
test.each([
  {
    end: "is cancelled",
    reserve: heard,
    // Before the answer of the reserve.
    cancelledAt: 2,
    error: expect.any(DictationCancelled) as unknown,
  },
  {
    end: "could not be sent",
    reserve: { type: "not-sent", error: "vault" } as const,
    cancelledAt: Infinity,
    error: "vault",
  },
])(
  "a Ditado that $end stores what it learned, and only then ends and reads the models file",
  async ({ reserve, cancelledAt, error }) => {
    let finishWrite = (): void => undefined;
    const write = vi.fn(
      () => new Promise<void>((resolve) => (finishWrite = resolve)),
    );
    const { http, core } = coreWith([gone, reserve], {
      read: () => Promise.resolve(null),
      write,
    });
    const methods = () => http.requests.map(({ method }) => method);
    const ended = vi.fn();
    const cancellation = {
      get cancelled() {
        return http.requests.length >= cancelledAt;
      },
    };
    void core.processDictation(recording, cancellation).catch(ended);

    await vi.waitFor(() => {
      expect(write).toHaveBeenCalledWith("model-status", expect.anything());
    });
    // Time for what does not wait for the storage.
    await new Promise((resolve) => setTimeout(resolve));
    expect(ended).not.toHaveBeenCalled();
    expect(methods()).toEqual(["POST", "POST"]);

    finishWrite();
    await vi.waitFor(() => {
      expect(ended).toHaveBeenCalledWith(error);
      expect(methods()).toEqual(["POST", "POST", "GET"]);
    });
  },
);

test("a Limpeza with an answer that is not JSON gives the raw text", async () => {
  const { core } = coreWith([heard, response(200, "Oi {")]);
  await expect(core.processDictation(recording)).resolves.toMatchObject({
    text: "oi",
    cleaned: false,
    warnings: ["inserted-without-cleanup"],
  });
});
