// Runs the Gradle wrapper with the given tasks, on any system.
//
// Without the Android SDK this says so and passes, except in CI.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { versionCode } from "./version-code.ts";

if (!process.env.ANDROID_HOME) {
  const needs =
    "The Android app needs the Android SDK, with its folder in ANDROID_HOME: https://developer.android.com/studio";
  // CI always has the SDK: there, a missing one is a failure.
  if (process.env.CI) {
    console.error(needs);
    process.exit(1);
  }
  console.warn(
    `SKIPPED: the Android app was NOT built or tested (${process.argv.slice(2).join(" ")}). ${needs}. ` +
      'The CI job "pnpm check" checks it.',
  );
  process.exit(0);
}

const { version } = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };

const windows = process.platform === "win32";
const { status, error } = spawnSync(
  windows ? ".\\gradlew.bat" : "./gradlew",
  [
    `-Popenmic.versionCode=${String(versionCode(version))}`,
    ...process.argv.slice(2),
  ],
  // Node only runs a .bat file through the shell.
  { cwd: import.meta.dirname, stdio: "inherit", shell: windows },
);
if (error) console.error(`Could not run Gradle: ${error.message}`);
process.exit(status ?? 1);
