import { describe, expect, test, vi } from "vitest";
import {
  createCore,
  type DictationResult,
  type HttpError,
  type HttpRequest,
  type HttpResult,
  type KeyState,
  type Recording,
} from "../src/index";
import dictationResult from "../wire/dictation-result.json";
import dictionaryFile from "../wire/dictionary-file.json";
import httpError from "../wire/http-error.json";
import httpRequest from "../wire/http-request.json";
import httpResult from "../wire/http-result.json";
import storage from "../wire/storage.json";
import systemLanguage from "../wire/system-language.json";
import { FakeClock, FakeHttp, FakeStorage, FakeSystem } from "./fakes";
import { parseWithModels } from "./expand-cases.ts";

// The files in `wire/` have what crosses between the core and its adapters.
// The tests of both apps read them too. The core does not use
// `dictation-limits.json` and `dictation-session.json`: they only keep the limits
// and the rules of a Ditado equal in the two apps. The annotations below only
// compile if the entries are exactly the variants.
type Exactly<Variant extends string, File> = Record<Variant, unknown> &
  Record<Exclude<keyof File, Variant>, never>;
const results: Exactly<HttpResult["type"], typeof httpResult> = httpResult;
const errors: Exactly<HttpError, typeof httpError> = httpError;

const variants: Exactly<DictationResult["type"], typeof dictationResult> =
  dictationResult;

const coreWith = (send: (request: HttpRequest) => Promise<HttpResult>) =>
  createCore({
    http: { send },
    storage: new FakeStorage({}),
    clock: new FakeClock("2026-01-02T03:04:05.000Z"),
    system: { language: () => Promise.resolve("pt-BR") },
  });

/** What the core makes of an answer of the adapter. */
function validateKey(send: (request: HttpRequest) => Promise<HttpResult>) {
  return coreWith(send).validateKey();
}

const recording: Recording = { audioRef: "recording-7", durationMs: 4200 };

describe("what crosses to the HTTP adapter", () => {
  test("the adapters are tested with requests of the core", async () => {
    const sent: HttpRequest[] = [];
    const core = coreWith((request) => {
      sent.push(request);
      return Promise.resolve(response(200, { body: '{"text":"Olá"}' }));
    });
    await core.validateKey();
    await core.processDictation(recording);
    await core.refreshModels();
    expect(sent).toHaveLength(4);
    // The core sends no headers yet. This one is only held to the type.
    const getWithHeaders: HttpRequest = {
      method: "GET",
      url: "https://api.groq.com/openai/v1/models",
      timeoutMs: 10_000,
      headers: { accept: "application/json" },
    };
    expect({
      get: sent[0],
      getWithHeaders,
      transcription: sent[1],
      cleanup: sent[2],
      models: sent[3],
    }).toEqual(parseWithModels(JSON.stringify(httpRequest)));
  });

  test.each(Object.entries(results))(
    "the core understands the result %s",
    async (_, result) => {
      const known: KeyState["type"][] = [
        "missing",
        "no-connection",
        "unverified",
      ];
      const state = await validateKey(() =>
        Promise.resolve(result as HttpResult),
      );
      expect(known).toContain(state.type);
    },
  );

  test.each(Object.entries(errors))(
    "the error %s is not taken for an answer about the key",
    async (variant, error) => {
      expect(error).toBe(variant);
      await expect(
        validateKey(() => {
          // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- Rust rejects with a string.
          return Promise.reject(error);
        }),
      ).rejects.toBe(error);
    },
  );
});

test("the adapters are tested with the documents that the core stores", async () => {
  const clock = new FakeClock("2026-01-02T03:04:05.000Z");
  const gone = response(404, {
    body: '{"error":{"code":"model_not_found"}}',
  });
  // The file of the repository does not arrive.
  const answers = [
    response(200, { body: '{"text":"Olá"}' }),
    gone,
    gone,
    response(503),
  ];
  const stored = new FakeStorage({});
  const read = vi.spyOn(stored, "read");
  const core = createCore({
    http: new FakeHttp(answers, clock),
    storage: stored,
    clock,
    system: new FakeSystem("pt-BR"),
  });
  await core.processDictation(recording);
  await core.addTerm({
    spelling: "Kaelith Conceição",
    heardForms: ["caelite conceição"],
  });
  await core.changeSettings({ languages: ["pt", "en"] });
  await vi.waitFor(() => {
    expect(stored.written).toEqual(
      parseWithModels(JSON.stringify(storage.written)),
    );
  });
  // Some are read more than once before the first write.
  expect(new Set(read.mock.calls.map(([name]) => name))).toEqual(
    new Set(Object.keys(storage.written)),
  );
  for (const { value } of read.mock.settledResults) {
    expect(value).toEqual(storage.neverWritten);
  }
});

test.each([
  ["known", "pt"],
  ["unknown", "en"],
] as const)(
  "the core understands a system language that is %s",
  async (entry, language) => {
    const core = createCore({
      http: {
        send: () => Promise.resolve(response(200, { body: '{"text":"Olá"}' })),
      },
      storage: new FakeStorage({}),
      clock: new FakeClock("2026-01-02T03:04:05.000Z"),
      system: new FakeSystem(systemLanguage[entry]),
    });
    expect(await core.processDictation(recording)).toMatchObject({ language });
  },
);

/** Answers of Groq, by the variant that the core makes of each one. */
const answers: Record<DictationResult["type"], HttpResult> = {
  // It is not an answer of the Limpeza, so the text has the warning.
  text: response(200, { body: '{"text":" Olá! Tudo certo?"}' }),
  "no-connection": { type: "network-error" },
  "rate-limited": response(429, { headers: { "retry-after": "120" } }),
  "key-refused": response(401),
  "key-missing": { type: "no-key" },
  unavailable: response(503),
};

function response(
  status: number,
  {
    headers = {},
    body = "",
  }: { headers?: Record<string, string>; body?: string } = {},
): HttpResult {
  return { type: "response", status, headers, body };
}

test.each(Object.entries(answers))(
  "the apps are tested with the result %s that the core gives",
  async (variant, answer) => {
    const core = coreWith(() => Promise.resolve(answer));
    expect(await core.processDictation(recording)).toEqual(
      variants[variant as DictationResult["type"]],
    );
  },
);

test("the apps are tested with a file of the Dicionário that the core makes and takes", async () => {
  const core = coreWith(() => Promise.reject(new Error("no network")));
  expect(await core.importDictionary(dictionaryFile)).toMatchObject({
    added: 3,
    refused: [],
  });
  expect(await core.exportDictionary()).toEqual(dictionaryFile);
});
