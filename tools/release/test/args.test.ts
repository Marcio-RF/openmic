import { expect, test } from "vitest";
import { parseCommandLine } from "../src/args.ts";

test("the folders have a default, and can be others", () => {
  expect(parseCommandLine(["build", "0.1.0"])).toEqual({
    command: "build",
    version: "0.1.0",
    keys: "C:\\dev\\openmic-keys",
    out: "C:\\dev\\openmic-builds",
  });
  expect(
    parseCommandLine(["draft", "1.2.3", "--keys", "D:\\k", "--out", "D:\\o"]),
  ).toEqual({
    command: "draft",
    version: "1.2.3",
    keys: "D:\\k",
    out: "D:\\o",
  });
});

// The draft is never what comes from leaving something out.
test.each([
  [[]],
  [["0.1.0"]],
  [["release", "0.1.0"]],
  [["draft"]],
  [["draft", "0.1.0", "0.2.0"]],
  [["draft", "0.1.0", "--publish"]],
])("refuses %j", (args) => {
  expect(() => parseCommandLine(args)).toThrow();
});
