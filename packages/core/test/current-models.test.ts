import { expect, test, vi } from "vitest";
import {
  createCore,
  type HttpPort,
  type HttpResult,
  type Ports,
} from "../src/index";
import { FakeClock, FakeStorage, FakeSystem } from "./fakes";

const recording = { audioRef: "recording-7", durationMs: 4200 };
const nothingHeard: HttpResult = {
  type: "response",
  status: 200,
  headers: {},
  body: '{"text":""}',
};

/** A core that never read the models file. */
const coreWith = (send: HttpPort["send"], ports: Partial<Ports> = {}) =>
  createCore({
    http: { send },
    storage: new FakeStorage({}),
    clock: new FakeClock("2026-01-02T03:04:05.000Z"),
    system: new FakeSystem("pt-BR"),
    ...ports,
  });

/** An HTTP port where the models file only arrives when the test says so. */
function slowModels() {
  const waiting: ((result: HttpResult) => void)[] = [];
  const send: HttpPort["send"] = ({ method }) =>
    method === "GET"
      ? new Promise((resolve) => waiting.push(resolve))
      : Promise.resolve(nothingHeard);
  return { send, waiting };
}

test("the result of a Ditado does not wait for the models file", async () => {
  const { send, waiting } = slowModels();
  const result = await coreWith(send).processDictation(recording);
  expect(result).toMatchObject({ type: "text", text: "" });
  await vi.waitFor(() => {
    expect(waiting).toHaveLength(1);
  });
});

test("two reads of the models file at the same time make one request", async () => {
  const { send, waiting } = slowModels();
  const core = coreWith(send);
  const reads = [core.refreshModels(), core.refreshModels()];
  await core.processDictation(recording);
  await new Promise((resolve) => setTimeout(resolve));
  expect(waiting).toHaveLength(1);

  // Without an answer, the next occasion tries again.
  waiting[0]?.({ type: "network-error" });
  await Promise.all(reads);
  void core.refreshModels();
  await vi.waitFor(() => {
    expect(waiting).toHaveLength(2);
  });
});

test("a Ditado that the platform could not send also reads the models file", async () => {
  const send = vi.fn<HttpPort["send"]>().mockRejectedValue("vault");
  await expect(coreWith(send).processDictation(recording)).rejects.toBe(
    "vault",
  );
  await vi.waitFor(() => {
    expect(send.mock.calls.map(([{ method }]) => method)).toEqual([
      "POST",
      "GET",
    ]);
  });
});
