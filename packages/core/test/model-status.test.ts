import { expect, test } from "vitest";
import { createCore, type StoragePort } from "../src/index";
import models from "../../../models.v1.json";
import { FakeClock, FakeHttp, FakeSystem } from "./fakes";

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
