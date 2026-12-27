import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  EMBEDDED_MODELS,
  InvalidModelsError,
  parseModels,
} from "../src/models";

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

test("the file of the repository is valid, and the app has the same one", () => {
  expect(parseModels(JSON.parse(repositoryFile))).toStrictEqual(
    EMBEDDED_MODELS,
  );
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
  ["a prompt for the transcription", "transcription.default.prompt", "Oi"],
  ["an address field", "cleanup.default.url", "api.example.com"],
  ["a field out of the format", "baseUrl", "api.example.com"],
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
