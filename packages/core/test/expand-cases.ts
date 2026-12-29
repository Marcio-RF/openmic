import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import type { Core, HttpRequest, JsonValue } from "../src/index";
import { EMBEDDED_FINGERPRINT } from "../src/models.ts";
import models from "../../../models.v1.json" with { type: "json" };
import type { ScheduledHttpResult } from "./fakes";

// The build runs this file with Node alone, which needs the extensions above.

/**
 * A case in full: what the runners of the cases read. A complete file in
 * `cases/` has this format too, except that its texts may have placeholders:
 *
 * `{{cleanup.default.prompt}}` and `{{cleanup.reserve.prompt}}` stand for those
 * prompts of `models.v1.json`, and `{{embedded.fingerprint}}` for what tells the
 * copy in the app from another, so that a change to the file does not change the
 * cases. In a request of the Limpeza, `{{maxTokens}}` stands for the limit of
 * the answer, by the words of its `<ditado>`, and `{{maxTokensWithReasoning}}`
 * for that of a model that reasons. `dictation-transcribed.json` and
 * `cleanup-reserve-model-not-found.json` have the real numbers.
 *
 * The first four fields are the ports. The core may not use one that is missing:
 * the case fails, even if the core hides the error. `documents: {}` is an empty
 * storage, which the core may use.
 *
 * The base of the Ditados, `dictation-transcribed.json`, read the models file
 * exactly an hour before its clock: too recent for the read of each day, and just
 * old enough for the one of each hour, when both models of a step are gone.
 */
export interface CoreCase {
  description: string;
  documents?: Record<string, JsonValue>;
  clock?: string;
  /** The language tag of the system, such as `pt-BR`. */
  systemLanguage?: string;
  http?: ScheduledHttpResult[];
  call: { operation: Operation; input: JsonValue };
  expect: Observed;
}

/** What a case can call: the operations of the core, and the port check. */
export type Operation = keyof Core | "checkPorts";

export interface Observed {
  /** What the call returned, or the name of the error it threw. */
  result: { value: JsonValue } | { error: string };
  requests: HttpRequest[];
  /** Only the documents the call wrote, in their final state. */
  documents: Record<string, JsonValue>;
}

/**
 * The other format of the files in `cases/`: only what is different from another
 * case, which may have a base too.
 *
 * A path has the names of the fields and the positions in the lists, from 0,
 * such as `http.1.status`. The three kinds of difference apply in this order:
 */
export interface CaseDifferences {
  /** The name of the other file, without `.json`. */
  base: string;
  description: string;
  /** New values, `null` included, in the place of what the base has there. */
  change?: Record<string, JsonValue>;
  /** Paths of the base. The positions are those of the base for all of them. */
  remove?: string[];
  /**
   * What the base does not have. In a list, it goes before the item that has the
   * position by then, or at the end.
   */
  add?: Record<string, JsonValue>;
}

/** The cases in full, from the content of the files, by name. */
export function expandCases(
  files: Record<string, unknown>,
): Record<string, CoreCase> {
  return Object.fromEntries(
    Object.keys(files).map((name) => {
      const merged = merge(files, name, []);
      return [name, inCase(name, () => complete(merged))];
    }),
  );
}

/** Reads the files of a directory of cases. */
export function readCases(directory: string): Record<string, CoreCase> {
  const files = readdirSync(directory).filter((file) => file.endsWith(".json"));
  return expandCases(
    Object.fromEntries(
      files.map((file) => {
        const name = basename(file, ".json");
        const json = readFileSync(join(directory, file), "utf8");
        return [name, inCase(name, () => JSON.parse(json) as unknown)];
      }),
    ),
  );
}

/** Writes one file for each case, in full, and leaves no other file there. */
export function writeExpandedCases(from: string, to: string): void {
  const cases = readCases(from);
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const [name, coreCase] of Object.entries(cases)) {
    const json = `${JSON.stringify(coreCase, null, 2)}\n`;
    writeFileSync(join(to, `${name}.json`), json);
  }
}

/** Reads a JSON file of the tests, with the values in their places. */
export function parseWithModels(json: string): unknown {
  return JSON.parse(json, (key, value: unknown) =>
    key === "value"
      ? withMaxTokens(value)
      : typeof value === "string"
        ? value
            .replace(
              /\{\{cleanup\.(default|reserve)\.prompt\}\}/,
              (_, role: "default" | "reserve") => models.cleanup[role].prompt,
            )
            .replace("{{embedded.fingerprint}}", EMBEDDED_FINGERPRINT)
        : value,
  );
}

/** The body of a Limpeza, with the number in its place. */
function withMaxTokens(value: unknown): unknown {
  const body = value as {
    max_completion_tokens?: unknown;
    messages: [unknown, { content: string }];
  } | null;
  const margin = { "{{maxTokens}}": 64, "{{maxTokensWithReasoning}}": 576 }[
    String(body?.max_completion_tokens)
  ];
  if (!body || margin === undefined) return value;
  const words = body.messages[1].content.split(" ").length;
  return { ...body, max_completion_tokens: words * 3 + margin };
}

function inCase<Result>(name: string, work: () => Result): Result {
  try {
    return work();
  } catch (error) {
    throw new Error(`The case ${name}: ${(error as Error).message}`, {
      cause: error,
    });
  }
}

type Fields = Record<string, unknown>;

/** The case with what it takes from its base, and the placeholders still in it. */
function merge(
  files: Record<string, unknown>,
  name: string,
  startedFrom: string[],
): Fields {
  const file = files[name];
  if (typeof file !== "object" || file === null || !("base" in file)) {
    return structuredClone(file) as Fields;
  }
  const { base, description, change, remove, add } = inCase(name, () => {
    checkFields(file, "", ["base", "description"], ["change", "remove", "add"]);
    const differences = file as unknown as CaseDifferences;
    if (!Object.hasOwn(files, differences.base)) {
      throw new Error(`there is no case "${differences.base}" to start from`);
    }
    const chain = [...startedFrom, name];
    if (chain.includes(differences.base)) {
      const circle = [...chain, differences.base].join(" > ");
      throw new Error(`the bases go in a circle: ${circle}`);
    }
    return differences;
  });
  const merged = merge(files, base, [...startedFrom, name]);
  return inCase(name, () => {
    merged.description = description;
    for (const [path, value] of Object.entries(change ?? {})) {
      const [parent, key] = placeOf(merged, path, "change");
      parent[key] = structuredClone(value);
    }
    const twice = remove?.find((path, index) => remove.indexOf(path) < index);
    if (twice !== undefined) {
      throw new Error(`remove: ${twice} is there more than once`);
    }
    // From the last position to the first, so that none moves before its turn.
    const fromTheEnd = [...(remove ?? [])].sort((one, other) =>
      other.localeCompare(one, "en", { numeric: true }),
    );
    for (const path of fromTheEnd) {
      const [parent, key] = placeOf(merged, path, "remove");
      if (Array.isArray(parent)) parent.splice(Number(key), 1);
      else Reflect.deleteProperty(parent, key);
    }
    for (const [path, value] of Object.entries(add ?? {})) {
      const [parent, key] = placeOf(merged, path, "add");
      const added = structuredClone(value);
      if (Array.isArray(parent)) parent.splice(Number(key), 0, added);
      else parent[key] = added;
    }
    return merged;
  });
}

/** The object or list that has the last step of the path, and that step. */
function placeOf(
  root: Fields,
  path: string,
  difference: "change" | "remove" | "add",
): [parent: Fields, key: string] {
  const keys = path.split(".");
  const last = keys.pop() ?? "";
  let parent: unknown = root;
  for (const key of keys) {
    if (!has(parent, key)) {
      throw new Error(`${difference}: the base has no place for ${path}`);
    }
    parent = parent[key];
  }
  const exists = has(parent, last);
  if (difference !== "add") {
    if (!exists) throw new Error(`${difference}: the base has no ${path}`);
    return [parent as Fields, last];
  }
  if (Array.isArray(parent)) {
    if (!exists && last !== String(parent.length)) {
      throw new Error(`add: ${path} is not a position of the list or its end`);
    }
  } else if (typeof parent !== "object" || parent === null) {
    throw new Error(`add: the base has no place for ${path}`);
  } else if (exists) {
    throw new Error(`add: the base already has ${path}`);
  }
  return [parent as Fields, last];
}

function has(parent: unknown, key: string): parent is Fields {
  return (
    typeof parent === "object" &&
    parent !== null &&
    Object.hasOwn(parent, key) &&
    // A list has a length too.
    (!Array.isArray(parent) || /^\d+$/.test(key))
  );
}

/** Puts the values in their places, and checks that nothing is left to do. */
function complete(merged: Fields): CoreCase {
  const json = JSON.stringify(parseWithModels(JSON.stringify(merged)));
  const placeholder = /\{\{.*?\}\}/.exec(json);
  if (placeholder) throw new Error(`${placeholder[0]} stands for nothing`);
  const coreCase = JSON.parse(json) as CoreCase;
  checkFields(
    coreCase,
    "",
    ["description", "call", "expect"],
    ["documents", "clock", "systemLanguage", "http"],
  );
  checkFields(coreCase.call, "call.", ["operation", "input"]);
  checkFields(coreCase.expect, "expect.", ["result", "requests", "documents"]);
  checkFields(coreCase.expect.result, "expect.result.", [
    "error" in coreCase.expect.result ? "error" : "value",
  ]);
  for (const [index, scheduled] of (coreCase.http ?? []).entries()) {
    const path = `http.${String(index)}.`;
    if (!Object.hasOwn(HTTP_FIELDS, scheduled.type)) {
      throw new Error(`${path}type is not one that is known`);
    }
    const fields = ["type", ...HTTP_FIELDS[scheduled.type]];
    checkFields(scheduled, path, fields, ["tookMs"]);
  }
  return coreCase;
}

/** What each scheduled result has, besides its type and `tookMs`. */
const HTTP_FIELDS: Record<ScheduledHttpResult["type"], string[]> = {
  response: ["status", "headers", "body"],
  timeout: [],
  "network-error": [],
  "no-key": [],
  "not-sent": ["error"],
};

function checkFields(
  value: object,
  path: string,
  required: string[],
  optional: string[] = [],
): void {
  const missing = required.find(
    (name) => (value as Fields)[name] === undefined,
  );
  if (missing !== undefined) throw new Error(`${path}${missing} is missing`);
  // A field that is not there is left out, and never null.
  const empty = optional.find((name) => (value as Fields)[name] === null);
  if (empty !== undefined) throw new Error(`${path}${empty} is null`);
  const known = [...required, ...optional];
  const unknown = Object.keys(value).find((name) => !known.includes(name));
  if (unknown !== undefined) {
    throw new Error(`${path}${unknown} is not a field of a case`);
  }
}
