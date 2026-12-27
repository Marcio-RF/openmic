import { expect, test } from "vitest";
import { parseCommandLine } from "../src/args.ts";

test("without arguments runs every case with the models of the repository", () => {
  expect(parseCommandLine([], {})).toEqual({
    audios: null,
    models: null,
    cases: [],
    list: false,
  });
});

test("takes the folder, another models file and the cases to run", () => {
  expect(
    parseCommandLine(
      [
        "D:/audios",
        "--models",
        "new.json",
        "--case",
        "a",
        "--case",
        "b",
        "--list",
      ],
      { LIMPEZA_CHECK_AUDIOS: "D:/others" },
    ),
  ).toEqual({
    audios: "D:/audios",
    models: "new.json",
    cases: ["a", "b"],
    list: true,
  });
});

test("takes the folder from the environment when there is no argument", () => {
  const { audios } = parseCommandLine([], { LIMPEZA_CHECK_AUDIOS: "D:/a" });
  expect(audios).toBe("D:/a");
});

test.each([[["a", "b"]], [["--unknown"]], [["--models"]]])(
  "refuses %j",
  (args) => {
    expect(() => parseCommandLine(args, {})).toThrow();
  },
);
