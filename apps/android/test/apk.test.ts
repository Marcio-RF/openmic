import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { newerThan } from "../scripts/apk.ts";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "openmic-apk-"));
  mkdirSync(join(folder, "src", "deep"), { recursive: true });
});
afterEach(() => {
  rmSync(folder, { recursive: true });
});

function file(name: string, seconds: number) {
  const path = join(folder, name);
  writeFileSync(path, "");
  utimesSync(path, seconds, seconds);
  return path;
}

test("a source changed after the APK is found, however deep", () => {
  const apk = file("app.apk", 1_000);
  file("src/old.kt", 900);
  const changed = file("src/deep/changed.kt", 1_100);
  expect(newerThan(apk, [join(folder, "src")])).toBe(changed);
});

test("with no source changed after the APK, there is none", () => {
  const apk = file("app.apk", 1_000);
  file("src/deep/old.kt", 900);
  expect(newerThan(apk, [join(folder, "src")])).toBeUndefined();
});
