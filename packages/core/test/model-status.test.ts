import { describe, expect, test, vi } from "vitest";
import {
  createCore,
  DictationCancelled,
  type HttpResult,
  type JsonValue,
  type StoragePort,
} from "../src/index";
import { EMBEDDED_FINGERPRINT } from "../src/models";
import models from "../../../models.v1.json";
import { FakeClock, FakeHttp, FakeStorage, FakeSystem } from "./fakes";

test("a storage that fails does not stop a Ditado", async () => {
  const broken = () => Promise.reject(new Error("disk"));
  const storage: StoragePort = { read: broken, write: broken };
  const clock = new FakeClock("2026-01-02T03:04:05.000Z");
  const gone = { error: { code: "model_not_found" } };
  const http = new FakeHttp(
    [
      { type: "response", status: 404, headers: {}, body: gone },
      { type: "response", status: 200, headers: {}, body: { text: "" } },
      { type: "network-error" },
    ],
    clock,
  );
  const system = new FakeSystem("pt-BR");

  const result = await createCore({
    http,
    storage,
    clock,
    system,
  }).processDictation({ audioRef: "recording-7", durationMs: 4200 });

  expect(result).toMatchObject({ type: "text", text: "" });
});

test("a storage that fails still lets the user know that there is no Limpeza", async () => {
  const broken = () => Promise.reject(new Error("disk"));
  const clock = new FakeClock("2026-01-02T03:04:05.000Z");
  const gone = {
    type: "response",
    status: 404,
    headers: {},
    body: { error: { code: "model_not_found" } },
  } as const;
  const http = new FakeHttp(
    [
      { type: "response", status: 200, headers: {}, body: { text: "oi" } },
      gone,
      gone,
      { type: "network-error" },
    ],
    clock,
  );

  const result = await createCore({
    http,
    storage: { read: broken, write: broken },
    clock,
    system: new FakeSystem("pt-BR"),
  }).processDictation({ audioRef: "recording-7", durationMs: 4200 });

  expect(result).toMatchObject({
    text: "oi",
    warnings: ["inserted-without-cleanup", "cleanup-unavailable"],
  });
});

test("a storage that fails does not stop the read of the models file, which is not repeated", async () => {
  const broken = () => Promise.reject(new Error("disk"));
  const clock = new FakeClock("2026-01-02T03:04:05.000Z");
  const file = structuredClone(models);
  file.transcription.default.model = "new-whisper";
  const http = new FakeHttp(
    [
      { type: "response", status: 200, headers: {}, body: file },
      { type: "response", status: 200, headers: {}, body: { text: "" } },
    ],
    clock,
  );
  const core = createCore({
    http,
    storage: { read: broken, write: broken },
    clock,
    system: new FakeSystem("pt-BR"),
  });

  await core.refreshModels();
  await core.refreshModels();
  await core.processDictation({ audioRef: "recording-7", durationMs: 4200 });

  expect(http.unexpected).toEqual([]);
  expect(http.requests[1]?.body).toMatchObject({
    parts: expect.arrayContaining([
      { name: "model", value: "new-whisper" },
    ]) as unknown,
  });
});

describe("two Ditados at the same time", () => {
  const NOW = Date.parse("2026-01-02T03:04:05.000Z");
  const whisper = models.transcription.default.model;
  const cleaner = models.cleanup.default.model;

  const answer = (
    status: number,
    body: JsonValue,
    headers: Record<string, string> = {},
  ): HttpResult => ({
    type: "response",
    status,
    headers,
    body: JSON.stringify(body),
  });
  const heard = (text: string) => answer(200, { text });
  const gone = answer(404, { error: { code: "model_not_found" } });
  const limited = (seconds: number) =>
    answer(429, {}, { "retry-after": String(seconds) });
  const cleaned = answer(200, {
    choices: [{ message: { content: "Oi." }, finish_reason: "stop" }],
  });

  /** A core whose requests wait until the test answers them, by their order. */
  function start(offline: { model: string; markedAt: number }[] = []) {
    const clock = new FakeClock(new Date(NOW).toISOString());
    const storage = new FakeStorage({
      "models-file": {
        version: 1,
        data: { file: null, readAt: NOW, embedded: EMBEDDED_FINGERPRINT },
      },
      "model-status": { version: 2, data: { offline, cleanupLimit: null } },
    });
    const waiting: ((result: HttpResult) => void)[] = [];
    const core = createCore({
      http: {
        send: () =>
          new Promise((resolve) => {
            waiting.push(resolve);
          }),
      },
      storage: {
        // Slow enough for two saves to meet.
        read: async (name) => {
          const document = await storage.read(name);
          await new Promise((resolve) => setTimeout(resolve, 5));
          return document;
        },
        write: (name, document) => storage.write(name, document),
      },
      clock,
      system: new FakeSystem("pt-BR"),
    });
    const requested = (count: number) =>
      vi.waitFor(() => {
        expect(waiting).toHaveLength(count);
      });
    return {
      clock,
      requested,
      /** Starts a Ditado, and returns when it waits for its first answer. */
      async dictate(cancellation = { cancelled: false }) {
        const result = core.processDictation(
          { audioRef: "recording-7", durationMs: 4200 },
          cancellation,
        );
        await requested(waiting.length + 1);
        // In an object, so that `await` does not wait for the Ditado too.
        return { result };
      },
      answer(request: number, result: HttpResult) {
        waiting[request]?.(result);
      },
      /** Answers, and returns when the Ditado waits for one more answer. */
      async answerUntilNext(request: number, result: HttpResult) {
        const count = waiting.length;
        waiting[request]?.(result);
        await requested(count + 1);
      },
      status: () => storage.written["model-status"],
    };
  }

  test("one that ends last keeps what the other learned", async () => {
    const app = start([{ model: whisper, markedAt: NOW - 24 * 3_600_000 }]);
    const cancellation = { cancelled: false };
    const first = await app.dictate(cancellation);
    cancellation.cancelled = true;
    app.clock.advance(1_000);
    const second = await app.dictate();
    await app.answerUntilNext(1, gone);
    await app.answerUntilNext(2, heard("oi"));
    await app.answerUntilNext(3, limited(60));
    app.answer(4, cleaned);
    await second.result;

    app.answer(0, heard("oi"));
    await expect(first.result).rejects.toBeInstanceOf(DictationCancelled);

    // The first one only forgets the mark that had expired, not the new one.
    expect(app.status()).toEqual({
      version: 2,
      data: {
        offline: [{ model: whisper, markedAt: NOW + 1_000 }],
        cleanupLimit: { model: cleaner, until: NOW + 61_000 },
      },
    });
  });

  test("one that ends last adds what it learned to what the other stored", async () => {
    const app = start();
    const first = await app.dictate();
    const second = await app.dictate();
    await app.answerUntilNext(1, gone);
    app.answer(2, heard(""));
    await second.result;

    await app.answerUntilNext(0, heard("oi"));
    await app.answerUntilNext(3, limited(60));
    app.answer(4, cleaned);
    await first.result;

    expect(app.status()).toEqual({
      version: 2,
      data: {
        offline: [{ model: whisper, markedAt: NOW }],
        cleanupLimit: { model: cleaner, until: NOW + 60_000 },
      },
    });
  });

  test("two that end together both store what they learned", async () => {
    const app = start();
    const first = await app.dictate();
    const second = await app.dictate();
    await app.answerUntilNext(0, gone);
    await app.answerUntilNext(1, heard("oi"));
    await app.answerUntilNext(3, limited(60));
    app.answer(2, heard(""));
    app.answer(4, cleaned);
    await Promise.all([first.result, second.result]);

    expect(app.status()).toEqual({
      version: 2,
      data: {
        offline: [{ model: whisper, markedAt: NOW }],
        cleanupLimit: { model: cleaner, until: NOW + 60_000 },
      },
    });
  });

  test.each([
    ["first", 600, 60],
    ["last", 60, 600],
  ])(
    "the longer limit of the same model stays when it is stored %s",
    async (_, storedFirst, storedLast) => {
      const app = start();
      const first = await app.dictate();
      const second = await app.dictate();
      await app.answerUntilNext(0, heard("oi"));
      await app.answerUntilNext(1, heard("oi"));
      await app.answerUntilNext(2, limited(storedFirst));
      await app.answerUntilNext(3, limited(storedLast));
      app.answer(4, cleaned);
      await first.result;
      app.answer(5, cleaned);
      await second.result;

      expect(app.status()).toMatchObject({
        data: { cleanupLimit: { model: cleaner, until: NOW + 600_000 } },
      });
    },
  );

  test("the later mark of the same model stays when it is stored first", async () => {
    const app = start();
    const first = await app.dictate();
    const second = await app.dictate();
    await app.answerUntilNext(0, gone);
    app.clock.advance(1_000);
    await app.answerUntilNext(1, gone);
    app.answer(3, heard(""));
    await second.result;
    app.answer(2, heard(""));
    await first.result;

    expect(app.status()).toMatchObject({
      data: { offline: [{ model: whisper, markedAt: NOW + 1_000 }] },
    });
  });

  test("only one tells the user that there is no Limpeza", async () => {
    const app = start();
    const first = await app.dictate();
    const second = await app.dictate();
    await app.answerUntilNext(0, heard("oi"));
    await app.answerUntilNext(1, heard("oi"));
    await app.answerUntilNext(2, gone);
    await app.answerUntilNext(3, gone);
    app.answer(4, gone);
    app.answer(5, gone);

    expect(await Promise.all([first.result, second.result])).toMatchObject([
      { warnings: ["inserted-without-cleanup", "cleanup-unavailable"] },
      { warnings: ["inserted-without-cleanup"] },
    ]);
  });
});
