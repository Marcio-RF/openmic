// Breaks the code on purpose, one break at a time, to see which test fails:
//   node apps/windows/scripts/break.ts <breaks.json>
//
// The file, which stays out of the repo, has the checks to run in the root and
// the breaks:
//   {
//     "run": "pnpm --filter @openmic/core exec vitest run test/key.test.ts",
//     "breaks": [
//       {
//         "name": "the key is not trimmed",
//         "edits": [{ "file": "packages/core/src/key.ts", "old": "a", "new": "b" }]
//       }
//     ]
//   }
//
// For Rust: "cargo test --locked --manifest-path apps/windows/src-tauri/Cargo.toml".
// It compiles in the `target` of this worktree, so run no other cargo meanwhile.
//
// It works in a copy, with what is not committed too, and deletes it at the end.
// The first run has nothing broken and must pass. A break only counts as caught
// with the name of a test that failed: the code may just not compile.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, toNamespacedPath } from "node:path";
import { stripVTControlCharacters } from "node:util";

interface Break {
  name: string;
  edits: { file: string; old: string; new: string }[];
}

const root = join(import.meta.dirname, "..", "..", "..");
const [list] = process.argv.slice(2);
if (!list) throw new Error("Which file has the breaks?");
const { run, breaks } = JSON.parse(readFileSync(list, "utf8")) as {
  run: string;
  breaks: Break[];
};

/** The files that change, with their new text. */
function broken({ name, edits }: Break): Map<string, string> {
  const files = new Map<string, string>();
  for (const edit of edits) {
    const text =
      files.get(edit.file) ?? readFileSync(join(root, edit.file), "utf8");
    const parts = text.split(edit.old);
    if (parts.length !== 2)
      throw new Error(
        `${name}: ${String(parts.length - 1)} matches in ${edit.file}, and not 1.`,
      );
    files.set(edit.file, parts.join(edit.new));
  }
  return files;
}
// All of them now, and not after minutes of tests.
const changes = breaks.map((one) => ({ name: one.name, files: broken(one) }));

const copy = mkdtempSync(join(tmpdir(), "openmic-break-"));

function sh(command: string) {
  const { status, stdout, stderr } = spawnSync(command, {
    cwd: copy,
    shell: true,
    encoding: "utf8",
    maxBuffer: 1024 ** 3,
    env: {
      ...process.env,
      CARGO_TARGET_DIR: join(root, "apps/windows/src-tauri/target"),
    },
  });
  const output = stripVTControlCharacters(`${stdout}\n${stderr}`);
  return { isGood: status === 0, output };
}

/** Of Vitest and of cargo. */
function failedTests(output: string): string[] {
  const names = [
    ...output.matchAll(/^.*\bFAIL\s+(.+ > .+)$/gm),
    ...output.matchAll(/^.*\btest (\S+) \.\.\. FAILED$/gm),
    ...output.matchAll(/^---- (\S+) stdout ----$/gm),
  ].map(([, name = ""]) => name.trim());
  return [...new Set(names)];
}

function mustPass(command: string) {
  const { isGood, output } = sh(command);
  if (!isGood)
    throw new Error(`With nothing broken, this failed: ${command}\n${output}`);
}

let missed = 0;
try {
  const { stdout } = spawnSync(
    "git",
    ["ls-files", "-z", "-co", "--exclude-standard"],
    { cwd: root, encoding: "utf8", maxBuffer: 1024 ** 3 },
  );
  for (const file of new Set(stdout.split("\0").filter(Boolean))) {
    // One that was deleted and not committed is still in the list.
    if (existsSync(join(root, file)))
      cpSync(join(root, file), join(copy, file));
  }
  mustPass("pnpm install --offline --frozen-lockfile");
  mustPass("pnpm --filter @openmic/core build");
  mustPass(run);
  console.log("Nothing broken: good");

  for (const { name, files } of changes) {
    for (const [file, text] of files) writeFileSync(join(copy, file), text);
    const { isGood, output } = sh(run);
    for (const file of files.keys()) cpSync(join(root, file), join(copy, file));
    const failed = failedTests(output);
    const isCaught = !isGood && failed.length > 0;
    if (!isCaught) missed++;
    console.log(`${isCaught ? "Caught" : "NOT CAUGHT"}: ${name}`);
    for (const test of failed) console.log(`  ${test}`);
    if (!isGood && !isCaught) console.log(output.trim().slice(-2_000));
  }
} finally {
  // Its paths may be too long for Windows without this.
  rmSync(toNamespacedPath(copy), { recursive: true, force: true });
}
process.exit(missed === 0 ? 0 : 1);
