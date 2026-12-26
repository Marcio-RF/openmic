// The Rust part of `pnpm check`: format, lint and tests of the Windows app.
//
// It only builds on Windows. Elsewhere this says so and passes, and the job
// "Rust (Windows)" in .github/workflows/ci.yml is what checks the code.
import { spawnSync } from "node:child_process";

const steps = [
  ["fmt", "--check"],
  ["clippy", "--locked", "--all-targets", "--", "--deny", "warnings"],
  ["test", "--locked"],
];

if (process.platform === "win32") {
  for (const args of steps) {
    const { status, error } = spawnSync("cargo", args, {
      cwd: new URL("src-tauri/", import.meta.url),
      stdio: "inherit",
    });
    if (error) {
      console.error(`Could not run cargo: ${error.message}`);
      console.error("The Windows app needs Rust: https://rustup.rs");
    }
    if (status !== 0) process.exit(1);
  }
} else {
  console.warn(
    `SKIPPED: the Rust code of the Windows app was NOT checked, because it does not build on ${process.platform}. ` +
      'The CI job "Rust (Windows)" checks it.',
  );
}
