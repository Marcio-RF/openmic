// Installs the dev APK on the emulator that is open, opens every section of the
// settings, prints their texts, and types an invented key in the field of the key:
//   pnpm --filter @openmic/android dev-check [emulator-5554]
//
// Then it opens the app by its icon, as in a new install, and looks at the first
// two steps of the first use. The others wait for a key that works.
//
// It fails if the app crashes or stops responding, or if the accessibility tree,
// which every accessibility service gets, has what was typed, or if the first use
// does not open or goes on without a key.
//
// It only commands an emulator: see `adb.ts`. It neither builds the APK nor
// opens the emulator, because this PC has no memory for Gradle and an emulator
// at the same time. The section "Android app" of CLAUDE.md says how to do both.
//
// It finds the sections by themselves, with no list of them: `SettingsPage.kt`
// marks each one, and whether it is open. It touches nothing else in them.
//
// The key is never saved, and the field is empty again at the end. The options of
// the app on that emulator go back to those of a new install.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { connect, openEmulator } from "./adb.ts";
import { newerThan } from "./apk.ts";
import { newCrashes } from "./crashes.ts";
import {
  closedSectionOf,
  joined,
  judgeKey,
  nextOf,
  nodesOf,
  pageOf,
  textsOf,
  wholeOf,
  type Node,
} from "./screen.ts";

const APP = "io.github.marciorf.openmic.dev";
const SETTINGS = `${APP}/io.github.marciorf.openmic.settings.SettingsActivity`;
/** As `SettingsActivity` has it: opens the settings on the field of the key. */
const ON_THE_KEY = "io.github.marciorf.openmic.GROQ_KEY";
/** Where the app keeps whether the first use is done. */
const OPTIONS = "files/documents/settings.json";
/** Not a key, and only digits: see `judgeKey`. */
const TYPED = "493817265049";
const DELETE = "67";
const LAUNCHER = "android.intent.category.LAUNCHER";
const NOWHERE = { left: 0, top: 0, right: 0, bottom: 0 };
/** Each one opens a section or scrolls half a screen. The page of a new install takes far fewer. */
const MOST_STEPS = 100;
/** A busy app may lose one. */
const MOST_TOUCHES = 5;
const BUILD =
  "With the emulator closed, run: pnpm turbo run build --filter=@openmic/android";

const android = join(import.meta.dirname, "..");
const app = join(android, "app");
const apk = join(app, "build", "outputs", "apk", "debug", "app-debug.apk");

const say = (text: string) => {
  console.log(`[dev-check] ${text}`);
};

/** Tries until there is an answer, for up to that many seconds. */
async function until<T>(
  seconds: number,
  problem: string,
  attempt: () => T | undefined,
): Promise<T> {
  const end = Date.now() + seconds * 1_000;
  do {
    const answer = attempt();
    if (answer !== undefined) return answer;
    await sleep(1_000);
  } while (Date.now() < end);
  throw new Error(`${problem} in ${String(seconds)} seconds.`);
}

async function check(serial: string) {
  const adb = connect(serial);
  const shell = (...args: string[]) => adb(["shell", ...args]);

  // While it is busy after its start, Android says that apps do not respond.
  let tries = 0;
  await until(600, "The emulator was not ready", () => {
    const hasStarted = shell("getprop", "sys.boot_completed").trim() === "1";
    const load = parseFloat(shell("cat", "/proc/loadavg"));
    if (hasStarted && load < 7) return true;
    if (tries++ % 15 === 0)
      say(
        `Waiting for the emulator, whose load has to fall to 7: ${String(load)}.`,
      );
    return undefined;
  });

  const events = () =>
    adb(["logcat", "-d", "-b", "events", "-v", "threadtime"]);
  // Ahead of the install: with the Accessibility Service on, Android may start
  // the app again right after it, and a crash there counts.
  const before = events();

  say(`Installing the APK on ${serial}.`);
  adb(["install", "-r", apk]);
  // Otherwise the first use would not open by itself again.
  shell("run-as", APP, "rm", "-f", OPTIONS);
  // Otherwise the question of Android covers the settings.
  shell("pm", "grant", APP, "android.permission.POST_NOTIFICATIONS");

  const failIfCrashed = () => {
    const crashes = newCrashes(before, events(), APP);
    if (crashes.length > 0)
      throw new Error(
        `The app crashed or stopped responding:\n${crashes.join("\n")}`,
      );
  };
  /**
   * Never during a Ditado: `uiautomator dump` restarts the Accessibility
   * Service, which cancels it. There, look with `screencap` and the log. The
   * install has just ended any Ditado, and nothing here starts one.
   */
  const readScreen = (isOpen: (nodes: Node[]) => unknown) => {
    failIfCrashed();
    const nodes = nodesOf(adb(["exec-out", "uiautomator", "dump", "/dev/tty"]));
    if (nodes?.some((node) => node.app === APP) && isOpen(nodes)) return nodes;
    if (nodes)
      say(`Waiting for the app: the screen is of ${nodes[0]?.app ?? ""}.`);
    return undefined;
  };
  const readSettings = (): Node[] | undefined => readScreen(pageOf);

  /** From the top. A section that is closed is opened before its screen counts. */
  const readPage = async () => {
    let page: string[] = [];
    let before = "";
    let touched = "";
    let touches = 0;
    for (let step = 0; step < MOST_STEPS; step++) {
      const nodes = await until(
        30,
        "The settings could not be read",
        readSettings,
      );
      const closed = closedSectionOf(nodes);
      if (closed) {
        const { left, top, right, bottom } = closed.bounds;
        const place = JSON.stringify(closed.bounds);
        touches = place === touched ? touches + 1 : 1;
        touched = place;
        if (touches > MOST_TOUCHES)
          throw new Error(
            `A section does not open. The screen has:\n${textsOf(nodes).join("\n")}`,
          );
        tap((left + right) / 2, (top + bottom) / 2);
        continue;
      }
      page = joined(page, textsOf(wholeOf(nodes)));
      // Also where each one is: a text may be longer than the screen.
      const now = JSON.stringify(nodes);
      if (now === before) return page;
      before = now;
      scrollDown(nodes);
    }
    throw new Error(`The settings did not end in ${String(MOST_STEPS)} steps.`);
  };
  const tap = (x: number, y: number) =>
    shell("input", "tap", ...[x, y].map((at) => String(Math.round(at))));
  /** Slowly, so that it stops where the finger does. */
  const scrollDown = (nodes: Node[]) => {
    const {
      left = 0,
      top = 0,
      right = 0,
      bottom = 0,
    } = pageOf(nodes)?.bounds ?? {};
    const x = String(Math.round((left + right) / 2));
    const at = (part: number) =>
      String(Math.round(top + (bottom - top) * part));
    shell("input", "swipe", x, at(0.75), x, at(0.25), "1500");
  };

  // From the start, also when the settings were left open, or scrolled.
  shell("am", "start", "-W", "--activity-clear-task", "-n", SETTINGS);
  let last = "";
  await until(90, "The settings could not be read", () => {
    const now = textsOf(readSettings() ?? []).join("\n");
    // The same twice: it is no longer loading.
    if (now !== "" && now === last) return true;
    last = now;
    return undefined;
  });
  const page = await readPage();
  console.log(`\n=== settings ===\n${page.join("\n")}\n`);

  // The keyboard and what opens with it may cover some texts, so only now.
  shell("am", "start", "-W", "-n", SETTINGS, "-a", ON_THE_KEY);
  const focused = () =>
    readSettings()?.some((node) => node.isPassword && node.isFocused) ||
    undefined;
  await until(30, "The field of the key did not get the focus", focused);

  const empty = () => {
    shell("input", "keyevent", ...Array<string>(TYPED.length).fill(DELETE));
  };
  try {
    await until(60, "The invented key did not get to its field", () => {
      // What is left of the attempt before, too.
      empty();
      // In pieces, because the app loses characters of a long text.
      for (const piece of TYPED.match(/.{1,4}/g) ?? [])
        shell("input", "text", piece);
      const nodes = readSettings();
      if (!nodes) return undefined;
      const verdict = judgeKey(nodes, TYPED);
      if (verdict === "readable")
        throw new Error(
          "The accessibility tree gives away what is typed in the field of the key.",
        );
      if (verdict === "hidden") return true;
      say("The field does not have the whole text: typing it again.");
      return undefined;
    });
  } finally {
    empty();
  }
  say("The accessibility tree does not have the key that was typed.");

  // As the icon of the app does. Any other intent opens the settings, as above.
  const icon = ["-a", "android.intent.action.MAIN", "-c", LAUNCHER];
  shell("am", "start", "-W", "--activity-clear-task", "-n", SETTINGS, ...icon);
  /** A step of the first use, once its button to go on is as expected. */
  const readStep = (name: string, goesOn: boolean) =>
    until(
      60,
      `The ${name} step of the first use did not come as it should`,
      () => {
        const nodes = readScreen(nextOf);
        return nodes && nextOf(nodes)?.isEnabled === goesOn ? nodes : undefined;
      },
    );
  const welcome = await readStep("first", true);
  console.log(`\n=== first use ===\n${textsOf(welcome).join("\n")}\n`);
  const { left, top, right, bottom } = nextOf(welcome)?.bounds ?? NOWHERE;
  tap((left + right) / 2, (top + bottom) / 2);
  // With a key that works, saved on that emulator before, it would go on.
  const key = await readStep("key", false);
  console.log(`${textsOf(key).join("\n")}\n`);
  say("The first use opens by itself, and does not go on without a key.");
  failIfCrashed();
  say("The app did not crash.");
}

try {
  const [serial = openEmulator()] = process.argv
    .slice(2)
    // pnpm gives the `--` that may come before the arguments.
    .filter((arg) => arg !== "--");
  if (!existsSync(apk)) throw new Error(`There is no dev APK. ${BUILD}`);
  const changed = newerThan(apk, [
    ...["main", "debug", "real"].map((name) => join(app, "src", name)),
    join(android, "..", "..", "packages", "core", "src"),
  ]);
  // Only a warning: git gives a new time to files that it did not change.
  if (changed) say(`WARNING: ${changed} is newer than the APK. ${BUILD}`);
  await check(serial);
  say("Passed.");
} catch (error) {
  console.error(`[dev-check] FAILED: ${(error as Error).message}`);
  process.exitCode = 1;
}
