import { expect, test } from "vitest";
import { parseCommandLine } from "../src/args.ts";

test("takes the folder and the languages spoken in each audio", () => {
  expect(
    parseCommandLine(["D:/audios", "--spoken", "1=pt", "--spoken", "3=pt+en"], {}),
  ).toEqual({
    folder: "D:/audios",
    spoken: new Map([
      [1, ["portuguese"]],
      [3, ["portuguese", "english"]],
    ]),
    list: false,
    transcripts: false,
  });
});

test("takes the folder from the environment when there is no argument", () => {
  const { folder } = parseCommandLine([], { GROQ_RISK_AUDIOS: "D:/audios" });
  expect(folder).toBe("D:/audios");
});

test("takes the flags", () => {
  expect(
    parseCommandLine(["D:/audios", "--list", "--transcripts"], {}),
  ).toMatchObject({ list: true, transcripts: true });
});

test.each([
  [[]],
  [["a", "b"]],
  [["a", "--spoken", "pt"]],
  [["a", "--spoken", "1=pt+"]],
  [["a", "--spoken", "0=pt"]],
  [["a", "--unknown"]],
])("refuses %j", (args) => {
  expect(() => parseCommandLine(args, {})).toThrow();
});
