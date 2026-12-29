import { expect, test } from "vitest";
import { UnsupportedDocumentVersionError } from "../src/documents";
import { checkPorts } from "../src/port-check";
import { FakeClock, FakeHttp, FakeStorage } from "./fakes";

test.each([
  ["that is not an object", [1, 0]],
  ["without a number of runs", { runs: "1", lastRunAt: 0 }],
  ["without the time of the last run", { runs: 1 }],
])("stored data %s is refused and stays as it was", async (_, data) => {
  const clock = new FakeClock("2026-01-02T03:04:05.000Z");
  const storage = new FakeStorage({ "port-check": { version: 1, data } });
  const http = new FakeHttp([{ type: "timeout" }], clock);

  await expect(checkPorts({ http, storage, clock })).rejects.toThrow(
    UnsupportedDocumentVersionError,
  );
  expect(storage.written).toEqual({});
});
