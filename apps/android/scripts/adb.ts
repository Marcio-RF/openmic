// The only way to a device: no other file runs `adb`. It refuses everything
// that is not an emulator, so that no command ever gets to a phone.
import { spawnSync } from "node:child_process";
import { join } from "node:path";

/** Runs `adb` with these arguments and gives what it prints. */
export type Adb = (args: string[]) => string;

const EMULATOR = /^emulator-\d+$/;

/** What `ro.hardware` says in an emulator, as in `Emulator.kt` of `src/fake`. */
const EMULATED = ["ranchu", "goldfish"];

/**
 * The `adb` of one emulator. The name is not enough: adb gives it to whatever
 * answers on a local port, which may lead to a phone. So this first asks for the
 * hardware, which changes nothing.
 */
export function connect(serial: string, run: Adb = runAdb): Adb {
  if (!EMULATOR.test(serial))
    throw new Error(
      `"${serial}" is not an emulator, and this never commands anything else.`,
    );
  const adb: Adb = (args) => run(["-s", serial, ...args]);
  const hardware = adb(["shell", "getprop", "ro.hardware"]).trim();
  if (!EMULATED.includes(hardware))
    throw new Error(
      `"${serial}" has the name of an emulator, but its hardware is "${hardware}", and not ${EMULATED.join(" or ")}. It may be a phone, so nothing was changed on it.`,
    );
  return adb;
}

/** The open emulator, from the answer of `adb devices`, which has the phones too. */
export function chooseEmulator(devices: string): string {
  const emulators = devices
    .split(/\r?\n/)
    .map((line) => line.split("\t"))
    .filter(([serial = ""]) => EMULATOR.test(serial));
  const ready = emulators.flatMap(([serial = "", state]) =>
    state === "device" ? [serial] : [],
  );
  const [emulator] = ready;
  if (ready.length > 1)
    throw new Error(`Say which emulator to use: ${ready.join(", ")}.`);
  if (emulator) return emulator;
  if (emulators.length > 0) throw new Error("The emulator is still starting.");
  throw new Error(
    'No emulator is open. The section "Android app" of CLAUDE.md says how to open one.',
  );
}

/** `adb devices` asks the program on this PC, and commands no device. */
export const openEmulator = () => chooseEmulator(runAdb(["devices"]));

function runAdb(args: string[]): string {
  const sdk = process.env.ANDROID_HOME;
  const { status, stdout, stderr, error } = spawnSync(
    sdk ? join(sdk, "platform-tools", "adb") : "adb",
    args,
    { encoding: "utf8", timeout: 180_000, maxBuffer: 64 * 1024 * 1024 },
  );
  // No answer must mean "nothing found", never "it did not run".
  if (error || status !== 0)
    throw new Error(
      `adb ${args.join(" ")} failed: ${error?.message ?? (stderr || stdout).trim()}`,
    );
  return stdout;
}
