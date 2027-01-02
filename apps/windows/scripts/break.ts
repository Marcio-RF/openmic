// Breaks the code on purpose, one break at a time, to see which test fails:
//   node apps/windows/scripts/break.ts <breaks.json>
//
// The file, which stays out of the repo, has the checks to run in the root and
// the breaks:
//   {
//     "run": "pnpm --filter @openmic/core exec vitest run --reporter=verbose test/key.test.ts",
//     "tests": "key",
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
// For Kotlin, with the class after `--tests`, or without it for all:
// "node apps/android/gradle.ts testDebugUnitTest --tests *.CipherKeyTest".
// For `src/testFake`, it is testFakeUnitTest.
// The names come from the results that Gradle writes.
//
// The reason of each failure is printed too, for the three, and a long line of it
// loses its middle: a timeout or another exception is not an assertion.
//
// `tests` is optional: a regular expression for the names of tests. At the end, it
// lists those that passed with nothing broken and that no break made fail. Vitest
// only prints the names of all the tests with `--reporter=verbose`.
//
// A break may take away the end of a loop. One that takes much longer than the
// first run is stopped, and counts as not caught. So does one that ends the
// process of the tests, such as by a stack overflow: no test says why it failed.
// To see it fail on an assertion, run only the test of that rule.
//
// It works in a copy, with what is not committed too, and deletes it at the end.
// What changes in the worktree after the copy does not get in.
// The first run has nothing broken and must pass. A break only counts as caught
// with the name of a test that failed: the code may just not compile.
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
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
const { run, tests, breaks } = JSON.parse(readFileSync(list, "utf8")) as {
  run: string;
  tests?: string;
  breaks: Break[];
};

const wanted = tests === undefined ? null : new RegExp(tests);

const mistakes: string[] = [];
/** The files that change, with their new text. */
function broken({ name, edits }: Break): Map<string, string> {
  const files = new Map<string, string>();
  for (const edit of edits) {
    const text =
      files.get(edit.file) ?? readFileSync(join(root, edit.file), "utf8");
    const parts = text.split(edit.old);
    if (parts.length !== 2)
      mistakes.push(
        `${name}: ${String(parts.length - 1)} matches in ${edit.file}, and not 1.`,
      );
    files.set(edit.file, parts.join(edit.new));
  }
  return files;
}
// All of them now, and not after minutes of tests.
const changes = breaks.map((one) => ({ name: one.name, files: broken(one) }));
if (mistakes.length > 0) throw new Error(mistakes.join("\n"));

const copy = mkdtempSync(join(tmpdir(), "openmic-break-"));

async function sh(command: string, limitMs?: number) {
  const child = spawn(command, {
    cwd: copy,
    shell: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      CARGO_TARGET_DIR: join(root, "apps/windows/src-tauri/target"),
    },
  });
  const printed = { stdout: "", stderr: "" };
  for (const name of ["stdout", "stderr"] as const) {
    child[name].setEncoding("utf8");
    child[name].on("data", (text: string) => (printed[name] += text));
  }
  let isHung = false;
  const timer =
    limitMs !== undefined &&
    setTimeout(() => {
      isHung = true;
      // `child.kill` only ends the shell, and leaves the tests running.
      spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)]);
    }, limitMs);
  const status = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  if (timer) clearTimeout(timer);
  const output = stripVTControlCharacters(
    `${printed.stdout}\n${printed.stderr}`,
  );
  return { isGood: status === 0, isHung, output };
}

/** The end matters too: what came is after what was expected. */
function short(reason: string): string {
  const LONGEST = 600;
  if (reason.length <= LONGEST) return reason;
  const half = LONGEST / 2 - 2;
  return `${reason.slice(0, half)} … ${reason.slice(-half)}`;
}

/** With a folder for each variant. */
const JUNIT_RESULTS = join(copy, "apps/android/app/build/test-results");

function unescapeXml(text: string): string {
  const named = new Map([
    ["lt", "<"],
    ["gt", ">"],
    ["quot", '"'],
    ["apos", "'"],
    ["amp", "&"],
  ]);
  return text.replace(/&(#?)(\w+);/g, (all, isNumber: string, code: string) =>
    isNumber
      ? // `x41` is hexadecimal.
        String.fromCodePoint(Number(code.replace(/^x/, "0x")))
      : (named.get(code) ?? all),
  );
}

/** Gradle prints no names, but leaves a file for each class. */
function junitTests() {
  const passed: string[] = [];
  /** With the reason of each one. */
  const failed = new Map<string, string>();
  const files = existsSync(JUNIT_RESULTS)
    ? readdirSync(JUNIT_RESULTS, { encoding: "utf8", recursive: true })
    : [];
  for (const file of files.filter((name) => name.endsWith(".xml"))) {
    const text = readFileSync(join(JUNIT_RESULTS, file), "utf8");
    for (const [
      ,
      name = "",
      inClass = "",
      inside,
      message = "",
    ] of text.matchAll(
      /<testcase name="([^"]*)" classname="(?:[^"]*\.)?([^".]*)"[^>]*?(?:\/>|>\s*(?:<(\w+))?(?: message="([^"]*)")?)/g,
    )) {
      const test = `${inClass} > ${unescapeXml(name)}`;
      // It begins with the class of the exception.
      if (inside === "failure") failed.set(test, unescapeXml(message).trim());
      else if (inside !== "skipped") passed.push(test);
    }
  }
  return { passed, failed };
}

/** Of Vitest and of cargo, with the reason of each one, empty if not found. */
function failedTests(output: string): Map<string, string> {
  const failed = new Map<string, string>();
  for (const [, name = ""] of output.matchAll(
    /^.*\btest (\S+) \.\.\. FAILED$/gm,
  ))
    failed.set(name, "");
  for (const [, name = "", printed = ""] of output.matchAll(
    /^---- (\S+) stdout ----$([\s\S]*?)(?=^note: run with|^---- |^failures:$)/gm,
  ))
    // Before the panic comes what the test printed.
    failed.set(
      name,
      printed.slice(Math.max(0, printed.indexOf("panicked at"))).trim(),
    );
  // Tests that failed for the same reason come together, before it.
  for (const [, names = "", printed = ""] of output.matchAll(
    /((?:^.*\bFAIL\s+.+ > .+\n)+)([\s\S]*?)(?=^.*\bFAIL\s|^⎯|(?![\s\S]))/gm,
  )) {
    const [error = ""] = printed.split("\n");
    const place = /^\s*❯ .*?([^\s/\\]+\.test\.\w+:\d+)/m.exec(printed)?.[1];
    for (const [, name = ""] of names.matchAll(/\bFAIL\s+(.+)$/gm))
      failed.set(
        name.trim(),
        place === undefined ? error : `${error}\n${place}`,
      );
  }
  return failed;
}

/**
 * How the process of the tests ended, if it was not by itself: of Gradle and of
 * cargo, which only says this when it is not the exit of a test that failed.
 */
const processEnd = (output: string): string | undefined =>
  /Process 'Gradle Test Executor \d+' finished with (.+)/.exec(output)?.[1] ??
  /^error: test failed.*\s+Caused by:\s+process didn't exit successfully: .*` \((.+)\)$/m.exec(
    output,
  )?.[1];

function passedTests(output: string): string[] {
  const names = [
    // Without the time that it took.
    ...output.matchAll(/^\s*[✓√]\s+(.+ > .+?)(?:\s+\d+ms)?$/gm),
    ...output.matchAll(/^test (\S+)(?: - should panic)? \.\.\. ok$/gm),
  ].map(([, name = ""]) => name.trim());
  return [...new Set(names)];
}

async function runTests(limitMs?: number) {
  // Or the results of the run before would count, if this one does not compile.
  rmSync(JUNIT_RESULTS, { recursive: true, force: true });
  const result = await sh(run, limitMs);
  const junit = junitTests();
  return {
    ...result,
    passed: [...passedTests(result.output), ...junit.passed],
    failed: new Map([...failedTests(result.output), ...junit.failed]),
  };
}

function checkPassed(
  command: string,
  result: { isGood: boolean; output: string },
) {
  if (!result.isGood)
    throw new Error(
      `With nothing broken, this failed: ${command}\n${result.output}`,
    );
}

async function mustPass(command: string) {
  checkPassed(command, await sh(command));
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
  await mustPass("pnpm install --offline --frozen-lockfile");
  await mustPass("pnpm --filter @openmic/core build");
  const start = performance.now();
  const unbroken = await runTests();
  checkPassed(run, unbroken);
  const { passed } = unbroken;
  // With room for the compilation of a break.
  const limitMs = Math.max(5 * (performance.now() - start), 120_000);
  const neverFailed = new Set(
    wanted ? passed.filter((name) => wanted.test(name)) : [],
  );
  if (wanted && neverFailed.size === 0)
    throw new Error("No test that passed has a name that matches `tests`.");
  console.log("Nothing broken: good");

  for (const { name, files } of changes) {
    const unchanged = new Map(
      [...files.keys()].map((file) => [file, readFileSync(join(copy, file))]),
    );
    for (const [file, text] of files) writeFileSync(join(copy, file), text);
    const { isGood, isHung, output, failed } = await runTests(limitMs);
    for (const [file, text] of unchanged) writeFileSync(join(copy, file), text);
    if (isHung) {
      missed++;
      console.log(`HUNG: ${name}`);
      continue;
    }
    const isCaught = !isGood && failed.size > 0;
    if (!isCaught) missed++;
    for (const test of failed.keys()) neverFailed.delete(test);
    const end = isGood || isCaught ? undefined : processEnd(output);
    console.log(
      end === undefined
        ? `${isCaught ? "Caught" : "NOT CAUGHT"}: ${name}`
        : `ENDED THE TESTS, not caught: ${name}\n  ${end}`,
    );
    for (const [test, reason] of failed) {
      console.log(`  ${test}`);
      if (reason)
        for (const line of reason.split("\n"))
          console.log(`    ${short(line)}`);
    }
    if (!isGood && !isCaught) console.log(output.trim().slice(-2_000));
  }
  if (wanted) {
    console.log(`Never failed: ${String(neverFailed.size)}`);
    for (const test of neverFailed) console.log(`  ${test}`);
  }
} finally {
  // Its paths may be too long for Windows without this.
  rmSync(toNamespacedPath(copy), { recursive: true, force: true });
}
process.exit(missed === 0 ? 0 : 1);
