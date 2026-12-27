// Runs the Gradle wrapper with the given tasks, on any system.
import { spawnSync } from "node:child_process";

if (!process.env.ANDROID_HOME) {
  console.error(
    "The Android app needs the Android SDK, with its folder in ANDROID_HOME: https://developer.android.com/studio",
  );
  process.exit(1);
}

const windows = process.platform === "win32";
const { status, error } = spawnSync(
  windows ? ".\\gradlew.bat" : "./gradlew",
  process.argv.slice(2),
  // Node only runs a .bat file through the shell.
  { cwd: import.meta.dirname, stdio: "inherit", shell: windows },
);
if (error) console.error(`Could not run Gradle: ${error.message}`);
process.exit(status ?? 1);
