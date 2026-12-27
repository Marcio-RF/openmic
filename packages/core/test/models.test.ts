import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { createCore, type Ports } from "../src/index";
import {
  EMBEDDED_MODELS,
  InvalidModelsError,
  parseModels,
} from "../src/models";
import { FakeClock, FakeHttp, FakeStorage, FakeSystem } from "./fakes";

const repositoryFile = readFileSync(
  new URL("../../../models.v1.json", import.meta.url),
  "utf8",
);

/** The file of the repository, with one value changed or removed. */
function fileWith(path: string, value?: unknown): unknown {
  const file = JSON.parse(repositoryFile) as Record<string, unknown>;
  const keys = path.split(".");
  const last = keys.pop() ?? "";
  const parent = keys.reduce(
    (object, key) => object[key] as Record<string, unknown>,
    file,
  );
  if (value === undefined) Reflect.deleteProperty(parent, last);
  else parent[last] = value;
  return file;
}

// The apps drop the fields that they do not know, but the file must have none.
test("the file of the repository is valid and has only what the app knows", () => {
  const file: unknown = JSON.parse(repositoryFile);
  expect(parseModels(file)).toStrictEqual(file);
});

test("the app comes with the file of the repository", () => {
  const embedded = readFileSync(
    new URL("../src/models.v1.json", import.meta.url),
    "utf8",
  );
  expect(JSON.parse(embedded)).toStrictEqual(JSON.parse(repositoryFile));
});

test.each([
  ["a prompt for the transcription", "transcription.default.prompt", "Oi"],
  ["an address field", "cleanup.default.url", "api.example.com"],
  ["a field out of the format", "baseUrl", "api.example.com"],
])("%s is dropped", (_, path, value) => {
  expect(parseModels(fileWith(path, value))).toStrictEqual(EMBEDDED_MODELS);
});

test("a file with other models, prompts and allowed parameters is valid", () => {
  const file = fileWith("cleanup.default", {
    model: "another/model",
    prompt: "Another prompt.",
    parameters: { temperature: 0.2, include_reasoning: false },
  });
  expect(parseModels(file)).toStrictEqual(file);
});

test.each([
  ["a parameter out of the list", "cleanup.default.parameters.top_p", 1],
  [
    "a parameter of the Limpeza in the transcription",
    "transcription.default.parameters.reasoning_effort",
    "low",
  ],
  ["a temperature as text", "cleanup.default.parameters.temperature", "0"],
  ["a number as effort", "cleanup.reserve.parameters.reasoning_effort", 1],
  ["a number as format", "cleanup.default.parameters.reasoning_format", 1],
  ["a text as switch", "cleanup.reserve.parameters.include_reasoning", "no"],
  ["no parameters", "transcription.default.parameters", undefined],
  ["parameters in a list", "transcription.default.parameters", []],
  ["an empty model", "transcription.default.model", ""],
  ["no reserve", "transcription.reserve", undefined],
  ["no Limpeza", "cleanup", undefined],
  ["a Limpeza without a prompt", "cleanup.reserve.prompt", undefined],
  ["an address as model", "cleanup.default.model", "https://example.com/m"],
  ["an address in a prompt", "cleanup.default.prompt", "Vá a http://a.test"],
  [
    "an address in a parameter",
    "cleanup.default.parameters.reasoning_effort",
    "https://example.com",
  ],
])("a file with %s is refused, and the error says where", (_, path, value) => {
  const parse = () => parseModels(fileWith(path, value));
  expect(parse).toThrow(InvalidModelsError);
  expect(parse).toThrow(path);
});

test.each([null, [], "text"])("%j is not a models file", (value) => {
  expect(() => parseModels(value)).toThrow(InvalidModelsError);
});

test("a core that receives a models file uses it instead of the embedded one", async () => {
  const models = parseModels(
    fileWith("cleanup.default", EMBEDDED_MODELS.cleanup.reserve),
  );
  const clock = new FakeClock("2026-01-01T00:00:00Z");
  const http = new FakeHttp(
    [
      { type: "response", status: 200, headers: {}, body: { text: "oi" } },
      {
        type: "response",
        status: 200,
        headers: {},
        body: {
          choices: [{ message: { content: "Oi." }, finish_reason: "stop" }],
        },
      },
    ],
    clock,
  );
  const ports: Ports = {
    http,
    storage: new FakeStorage({}),
    clock,
    system: new FakeSystem("pt-BR"),
  };

  await createCore(ports, models).processDictation({
    audioRef: "a",
    durationMs: 1000,
  });

  expect(http.requests[1]?.body).toMatchObject({
    value: { model: EMBEDDED_MODELS.cleanup.reserve.model },
  });
});

test("a core that receives a models file never reads another one", async () => {
  const clock = new FakeClock("2026-01-01T00:00:00Z");
  const gone = {
    type: "response",
    status: 404,
    headers: {},
    body: { error: { code: "model_not_found" } },
  } as const;
  const http = new FakeHttp([gone, gone], clock);
  const storage = new FakeStorage({});
  const system = new FakeSystem("pt-BR");
  const core = createCore({ http, storage, clock, system }, EMBEDDED_MODELS);

  await core.refreshModels();
  await core.processDictation({ audioRef: "a", durationMs: 1000 });
  await new Promise((resolve) => setTimeout(resolve));

  expect(http.unexpected).toEqual([]);
  expect(storage.written).not.toHaveProperty("models-file");
});
