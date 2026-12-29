import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { expandCases, writeExpandedCases } from "./expand-cases.ts";

const complete = {
  description: "Two requests",
  documents: { list: { version: 1, data: ["mine"] } },
  clock: "2026-01-02T03:04:05.000Z",
  systemLanguage: "pt-BR",
  http: [
    { type: "response", status: 200, headers: {}, body: { text: "oi" } },
    { type: "timeout" },
  ],
  call: { operation: "validateKey", input: null },
  expect: {
    result: { value: { type: "valid", language: "pt" } },
    requests: [{ url: "first" }, { url: "second" }],
    documents: {},
  },
};

/** The case that starts from the complete one, with the differences. */
function expanded(differences: object): unknown {
  return expandCases({
    complete,
    other: { base: "complete", description: "Other", ...differences },
  }).other;
}

describe("a case that starts from another", () => {
  test("has what its base has, with its own description", () => {
    expect(expanded({})).toStrictEqual({ ...complete, description: "Other" });
  });

  test("changes a field, or an item of a list, without the rest of it", () => {
    expect(
      expanded({
        change: {
          "http.0.status": 503,
          "http.1": { type: "network-error" },
          "expect.result.value.language": null,
        },
      }),
    ).toStrictEqual({
      ...complete,
      description: "Other",
      http: [
        { type: "response", status: 503, headers: {}, body: { text: "oi" } },
        { type: "network-error" },
      ],
      expect: {
        ...complete.expect,
        result: { value: { type: "valid", language: null } },
      },
    });
  });

  test("removes by the positions of the base, in any order", () => {
    expect(
      expanded({
        remove: ["clock", "http.0", "http.1", "expect.result.value.language"],
      }),
    ).toStrictEqual({
      description: "Other",
      documents: complete.documents,
      systemLanguage: "pt-BR",
      http: [],
      call: complete.call,
      expect: { ...complete.expect, result: { value: { type: "valid" } } },
    });
  });

  test("adds a field, and an item before another or at the end", () => {
    expect(
      expanded({
        remove: ["expect.requests.0"],
        add: {
          "documents.settings": null,
          "expect.requests.0": { url: "new first" },
          "expect.requests.2": { url: "last" },
        },
      }),
    ).toStrictEqual({
      ...complete,
      description: "Other",
      documents: { ...complete.documents, settings: null },
      expect: {
        ...complete.expect,
        requests: [{ url: "new first" }, { url: "second" }, { url: "last" }],
      },
    });
  });

  test("may be the base of another, in any order of the files", () => {
    const cases = expandCases({
      last: {
        base: "middle",
        description: "Last",
        change: { "http.1": { type: "no-key" } },
      },
      middle: {
        base: "complete",
        description: "Middle",
        remove: ["http.0"],
        add: { "http.0": { type: "network-error" } },
      },
      complete,
    });
    expect(cases.last?.http).toStrictEqual([
      { type: "network-error" },
      { type: "no-key" },
    ]);
    // Nor does a case change the one that it starts from.
    expect(cases.middle?.http).toStrictEqual([
      { type: "network-error" },
      { type: "timeout" },
    ]);
    expect(cases.complete).toStrictEqual(complete);
  });
});

test.each<[string, object, string]>([
  ["a base that does not exist", { base: "gone" }, 'no case "gone"'],
  ["itself as base", { base: "other" }, "other > other"],
  ["a change of what is not there", { change: { "http.2.status": 1 } }, "http"],
  ["a removal of what is not there", { remove: ["documents.x"] }, "documents"],
  ["a removal of what a list has", { remove: ["http.length"] }, "http.length"],
  ["the same removal twice", { remove: ["http.0", "http.0"] }, "http.0"],
  ["an addition of what is there", { add: { clock: "" } }, "clock"],
  ["an addition to what is not there", { add: { "a.b": 1 } }, "a.b"],
  ["an addition far from the end", { add: { "http.3": {} } }, "http.3"],
  ["a field that does not exist", { chnage: {} }, "chnage"],
  ["a field of a complete case", { clock: "" }, "clock"],
  ["a new field that does not exist", { add: { timezone: "" } }, "timezone"],
  ["another field in the call", { add: { "call.inptu": 1 } }, "call.inptu"],
  ["another field in expect", { add: { "expect.a": 1 } }, "expect.a"],
  ["a result and an error", { add: { "expect.result.error": "" } }, "result"],
  ["another field in an answer", { add: { "http.1.status": 1 } }, "http.1"],
  ["an unknown answer", { change: { "http.1.type": "lost" } }, "http.1.type"],
  ["no expected requests", { remove: ["expect.requests"] }, "expect.requests"],
  ["null documents", { change: { documents: null } }, "documents"],
  ["a null clock", { change: { clock: null } }, "clock"],
  ["a null language", { change: { systemLanguage: null } }, "systemLanguage"],
  ["null answers", { change: { http: null } }, "http"],
  ["no description", { description: undefined }, "description"],
  [
    "an unknown placeholder",
    { change: { "call.input": "{{promt}}" } },
    "{{promt}}",
  ],
])("a case with %s is an error that names it", (_, differences, detail) => {
  const expand = () => expanded(differences);
  expect(expand).toThrow(/\bother\b/);
  expect(expand).toThrow(detail);
});

test("bases in a circle are an error that names the cases", () => {
  const description = "";
  expect(() =>
    expandCases({
      a: { base: "b", description },
      b: { base: "c", description },
      c: { base: "b", description },
    }),
  ).toThrow("b > c > b");
});

test("a complete case with a field that does not exist is an error that names it", () => {
  expect(() =>
    expandCases({ whole: { ...complete, timezone: "UTC" } }),
  ).toThrow(/whole.*timezone/);
});

test("the build writes each case in full, and only the cases that exist", () => {
  const root = mkdtempSync(join(tmpdir(), "openmic-cases-"));
  try {
    const from = join(root, "cases");
    const to = join(root, "dist", "cases");
    mkdirSync(from);
    mkdirSync(to, { recursive: true });
    writeFileSync(join(to, "deleted.json"), "{}");
    writeFileSync(join(from, "complete.json"), JSON.stringify(complete));
    writeFileSync(
      join(from, "other.json"),
      JSON.stringify({
        base: "complete",
        description: "Other",
        remove: ["documents"],
        change: { "call.input": "{{embedded.fingerprint}}" },
      }),
    );

    writeExpandedCases(from, to);

    expect(readdirSync(to).sort()).toEqual(["complete.json", "other.json"]);
    const other = readFileSync(join(to, "other.json"), "utf8");
    expect(JSON.parse(other)).toEqual({
      description: "Other",
      clock: complete.clock,
      systemLanguage: complete.systemLanguage,
      http: complete.http,
      call: {
        operation: "validateKey",
        input: expect.stringMatching(/^[0-9a-f]{8}$/) as unknown,
      },
      expect: complete.expect,
    });
  } finally {
    rmSync(root, { recursive: true });
  }
});
