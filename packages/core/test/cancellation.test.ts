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

const NOW = "2026-01-02T03:04:05.000Z";

/**
 * A Ditado that the user cancels while Groq answers the given request. The
 * models file was already read, unless the test says otherwise.
 */
async function cancelledAt(
  request: number,
  readAt: number | null = Date.parse(NOW),
  languages = ["pt"],
) {
  const clock = new FakeClock(NOW);
  const http = new FakeHttp([heard, withoutModel, withoutModel], clock);
  const storage = new FakeStorage({
    "models-file": {
      version: 1,
      data: { file: null, readAt, embedded: EMBEDDED_FINGERPRINT },
    },
  });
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
