import { expect, test } from "vitest";
import { createCore, type StoragePort } from "../src/index";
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
