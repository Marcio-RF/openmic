import { expect, test } from "vitest";
import { verifySignature } from "../src/minisign.ts";
import { TAURI_PUBLIC_KEY, TAURI_SIGNATURE } from "./fixtures.ts";
import { UpdaterKey } from "./updater-key.ts";

const data = Buffer.from("data\n");

/** The same file, in base64, with a change in its text. */
const changed = (file: string, from: string, to: string) =>
  Buffer.from(
    Buffer.from(file, "base64").toString().replace(from, to),
  ).toString("base64");

test("accepts a signature that Tauri made, and gives what it says", () => {
  expect(verifySignature(data, TAURI_SIGNATURE, TAURI_PUBLIC_KEY)).toBe(
    "timestamp:1798843973\tfile:f.bin\tversion:0.1.0",
  );
});

test.each([
  ["another file", Buffer.from("date\n"), TAURI_SIGNATURE, "not of this file"],
  [
    "another version in the comment",
    data,
    changed(TAURI_SIGNATURE, "version:0.1.0", "version:0.2.0"),
    "comment of the signature was changed",
  ],
  ["something else", data, "bm90aGluZw==", "not one of minisign"],
  [
    "a signature of another key",
    data,
    new UpdaterKey().sign(data, "version:0.1.0"),
    "another key",
  ],
])("refuses %s", (_, file, signature, message) => {
  expect(() => verifySignature(file, signature, TAURI_PUBLIC_KEY)).toThrow(
    message,
  );
});
