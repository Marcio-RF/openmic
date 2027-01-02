import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { versionCode } from "../../../apps/android/version-code.ts";
import { buildApps, signApps } from "./apps.ts";
import type { Request } from "./args.ts";
import {
  checkMain,
  checkNotReleased,
  checkUnchanged,
  createDraft,
  undoCommands,
} from "./github.ts";
import { findKeys, Signer } from "./keys.ts";
import { latestJson } from "./latest-json.ts";
import { runOrStop, type Machine } from "./machine.ts";
import { findTools, git } from "./tools.ts";

/**
 * Makes the two signed apps and, with `draft`, the tag and the draft of the
 * Release. What is quick to refuse comes first, then what is slow, and what others
 * can see comes last. It throws with what to do.
 */
export function release(
  root: string,
  request: Request,
  machine: Machine,
): void {
  const { command, version } = request;
  const isDraft = command === "draft";
  const tag = `v${version}`;

  checkVersion(root, version);
  if (machine.platform !== "win32-x64") {
    throw new Error(
      "The Windows app is only built on Windows, 64-bit Intel or AMD.",
    );
  }
  if (!machine.hasTerminal) {
    throw new Error(
      "The passwords are typed in a terminal: run this in PowerShell, without a pipe.",
    );
  }
  const keys = findKeys(resolve(request.keys));
  checkOutsideGit(machine, resolve(request.keys), "--keys");
  checkOutsideGit(machine, resolve(request.out), "--out");
  const tools = findTools(root, machine);
  let commit = "";
  if (isDraft) {
    commit = checkMain(machine);
    checkNotReleased(machine, tag);
    runOrStop(
      machine,
      {
        command: "pnpm",
        args: ["--filter", "@openmic/core", "released", "check", version],
        terminal: true,
      },
      `The sample of ${version} is not right: see "The released formats" in the README.`,
    );
  } else {
    machine.log(
      `This only makes the files, from ${git(machine, "describe", "--always", "--dirty")}: no tag, no Release, and no check of the code.`,
    );
  }

  machine.log(
    "\nEach password is asked twice: now, to check it before the long part, and at the end, to sign.",
  );
  const signer = new Signer(machine, tools, keys, version);
  const certificate = signer.tryKeys();

  if (isDraft) {
    machine.log("\nRunning pnpm check...");
    runOrStop(
      machine,
      { command: "pnpm", args: ["check"], terminal: true },
      "pnpm check failed.",
    );
  }
  const built = buildApps(root, machine, tools, version);

  // Nobody takes the others for the files of a Release, and no app finds them in one.
  const [prefix, suffix] = isDraft
    ? ["", ""]
    : ["NOT-RELEASED-", "-not-released"];
  const folder = join(
    resolve(request.out),
    `${version}-${timeOf(machine.now())}${suffix}`,
  );
  mkdirSync(folder, { recursive: true });
  const files = {
    installer: join(folder, `${prefix}OpenMic_${version}_x64-setup.exe`),
    apk: join(folder, `${prefix}OpenMic_${version}.apk`),
  };
  // The bell, because the builds take long.
  machine.log("\n\u0007The apps are ready. Now they are signed.");
  const signature = signApps(machine, tools, signer, built, files, certificate);
  const latest = join(folder, `${prefix}latest.json`);
  writeFileSync(
    latest,
    latestJson(
      version,
      { installer: basename(files.installer), apk: basename(files.apk) },
      signature,
    ),
  );

  if (!isDraft) {
    machine.log(
      `\nNO RELEASE WAS MADE: no tag, and nothing was sent to GitHub.\nThe signed files, to try them, are in ${folder}`,
    );
    return;
  }

  checkUnchanged(machine, commit);
  checkNotReleased(machine, tag);
  const url = createDraft(machine, {
    version,
    commit,
    notes: join(root, "docs/install-notes.md"),
    files: [files.installer, files.apk, latest],
  });
  machine.log(
    `\nThe draft is ready, and nobody else sees it: ${url}
The same files are in ${folder}
Now follow docs/roteiro/curto.md with the files of the draft, and publish it by hand on that page.
To give up on this draft:
  ${Object.values(undoCommands(tag)).join("\n  ")}`,
  );
}

/** One version, of `package.json`, for everything. */
function checkVersion(root: string, version: string): void {
  versionCode(version);
  const file = readFileSync(join(root, "package.json"), "utf8");
  const { version: here } = JSON.parse(file) as { version: string };
  if (here !== version) {
    throw new Error(
      `package.json has the version ${here}, and not ${version}.`,
    );
  }
}

/** Keys and apps never go in a repository, not even by mistake. */
function checkOutsideGit(
  machine: Machine,
  folder: string,
  option: string,
): void {
  let existing = folder;
  while (!existsSync(existing)) {
    if (dirname(existing) === existing) {
      throw new Error(`There is no ${existing} for ${option}.`);
    }
    existing = dirname(existing);
  }
  let inside: string;
  try {
    inside = git(machine, "-C", existing, "rev-parse", "--is-inside-work-tree");
  } catch (error) {
    // Any other failure, such as a folder of another user, says nothing of where
    // it is.
    if (/not a git repository \(or any/.test((error as Error).message)) return;
    throw error;
  }
  if (inside === "true") {
    throw new Error(`${folder} is in a git repository: use another ${option}.`);
  }
}

/** Such as 20270131-235959, in the time of this PC. */
function timeOf(now: Date): string {
  const two = (number: number) => String(number).padStart(2, "0");
  const day = [now.getMonth() + 1, now.getDate()].map(two).join("");
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()];
  return `${String(now.getFullYear())}${day}-${time.map(two).join("")}`;
}
