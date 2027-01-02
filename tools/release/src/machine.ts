import { spawnSync } from "node:child_process";

/** One program to run, and what it needs. */
export interface Call {
  command: string;
  args: string[];
  /** The root of the repository, if there is none. */
  cwd?: string;
  /**
   * With it, the program has the terminal of the person: it shows its output and
   * can ask for a password. Without it, its output comes back.
   */
  terminal?: boolean;
  env: Record<string, string | undefined>;
}

export interface Result {
  /** `null` if it could not start or was stopped. */
  status: number | null;
  stdout: string;
  stderr: string;
}

/** What the release needs from the computer. The tests have a fake one. */
export interface Machine {
  run(call: Call): Result;
  log(line: string): void;
  now(): Date;
  env: Record<string, string | undefined>;
  /** Such as `win32-x64`. */
  platform: string;
  /** If a person can type a password. */
  hasTerminal: boolean;
}

export function thisMachine(root: string): Machine {
  return {
    run({ command, args, cwd = root, terminal = false, env }) {
      const result = spawnSync(command, args, {
        cwd,
        env,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        stdio: terminal ? "inherit" : ["ignore", "pipe", "pipe"],
        // On Windows pnpm is a script, which Node only runs through the shell.
        // No argument that it gets has a space or comes from outside.
        shell: command === "pnpm",
      });
      // With "inherit" there is no output, which the types do not say.
      const { stdout, stderr } = result as Partial<typeof result>;
      return {
        status: result.status,
        stdout: stdout ?? "",
        stderr: result.error?.message ?? stderr ?? "",
      };
    },
    log(line) {
      console.log(line);
    },
    now: () => new Date(),
    env: process.env,
    platform: `${process.platform}-${process.arch}`,
    hasTerminal: process.stdin.isTTY && process.stdout.isTTY,
  };
}

const INTERRUPTED = [
  130, // Java
  0xc000013a, // The others, on Windows
];

/** Runs it and gives its output, or throws with what it was for. */
export function runOrStop(
  machine: Machine,
  call: Omit<Call, "env">,
  failure: string,
): string {
  const { status, stdout, stderr } = machine.run({
    ...call,
    env: cleanEnvironment(machine.env),
  });
  if (status === null || INTERRUPTED.includes(status)) {
    throw new Interrupted(`${failure} It was stopped. ${stderr}`.trim());
  }
  if (status !== 0) throw new Error(`${failure} ${stderr}`.trim());
  return stdout.trim();
}

/** Ctrl+C, or a program that did not start: there is no use in trying again. */
export class Interrupted extends Error {}

/**
 * Without what could change the apps (another configuration, folder or key) and
 * without secrets that the programs do not need. A password in the environment
 * would be used in place of asking for it.
 */
function cleanEnvironment(env: Machine["env"]): Machine["env"] {
  const unwanted =
    /^(TAURI_.*|ORG_GRADLE_PROJECT_.*|VITE_.*|CARGO_TARGET_DIR|CARGO_BUILD_TARGET|STATIC_VCRUNTIME|GROQ_API_KEY)$/i;
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !unwanted.test(name)),
  );
}
