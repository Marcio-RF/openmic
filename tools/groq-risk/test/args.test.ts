import { expect, test } from "vitest";
import { parseCommandLine } from "../src/args.ts";

test("takes the folder and the languages spoken in each audio", () => {
  expect(
    parseCommandLine(
      ["D:/audios", "--spoken", "1=pt", "--spoken", "3=pt+en"],
      {},
    ),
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

test.each([
  ["pt-BR", ["portuguese"]],
  ["en-US+pt-br", ["english", "portuguese"]],
  ["pt-BR+pt-PT", ["portuguese"]],
])("takes %s as the base languages", (languages, expected) => {
  const { spoken } = parseCommandLine(["a", "--spoken", `1=${languages}`], {});
  expect(spoken.get(1)).toEqual(expected);
});

test("refuses to declare the same audio twice", () => {
  expect(() =>
    parseCommandLine(["a", "--spoken", "1=pt", "--spoken", "1=en"], {}),
  ).toThrow("audio 1 twice");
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
  [["a", "--spoken", "1=xx"]],
  [["a", "--spoken", "1=xx-BR"]],
  [["a", "--spoken", "1=und"]],
  [["a", "--spoken", "1=banana"]],
  [["a", "--unknown"]],
])("refuses %j", (args) => {
  expect(() => parseCommandLine(args, {})).toThrow();
});
