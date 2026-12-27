import { expect, test, vi } from "vitest";
import {
  createCore,
  type HttpPort,
  type HttpResult,
  type JsonValue,
  type StoragePort,
} from "../src/index";
import { FakeClock, FakeHttp, FakeStorage, FakeSystem } from "./fakes";

test("the text does not wait for the models file to be read again", async () => {
  const response = (status: number, body: JsonValue): HttpResult => ({
    type: "response",
    status,
    headers: {},
    body: JSON.stringify(body),
  });
  const gone = response(404, { error: { code: "model_not_found" } });
  const send = vi
    .fn<HttpPort["send"]>()
    .mockResolvedValueOnce(response(200, { text: "oi" }))
    .mockResolvedValueOnce(gone)
    .mockResolvedValueOnce(gone)
    // The answer about the file never comes.
    .mockReturnValue(new Promise(() => undefined));

  const result = await createCore({
    http: { send },
    storage: new FakeStorage({}),
    clock: new FakeClock("2026-01-02T03:04:05.000Z"),
    system: new FakeSystem("pt-BR"),
  }).processDictation({ audioRef: "recording-7", durationMs: 4200 });

  expect(result).toMatchObject({ type: "text", text: "oi" });
  await vi.waitFor(() => {
    expect(send).toHaveBeenCalledTimes(4);
  });
});

test("a storage that fails does not stop a Ditado", async () => {
  const broken = () => Promise.reject(new Error("disk"));
  const storage: StoragePort = { read: broken, write: broken };
  const clock = new FakeClock("2026-01-02T03:04:05.000Z");
  const gone = { error: { code: "model_not_found" } };
  const http = new FakeHttp(
    [
      { type: "response", status: 404, headers: {}, body: gone },
      { type: "response", status: 200, headers: {}, body: { text: "" } },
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
