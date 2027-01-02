import { copyFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { versionCode } from "../../../apps/android/version-code.ts";
import { runOrStop, type Machine } from "./machine.ts";
import type { Signer } from "./keys.ts";
import { apksigner, type Tools } from "./tools.ts";

const ANDROID_ID = "io.github.marciorf.openmic";
const WINDOWS_NAME = "OpenMic";

/** What the builds leave, without a signature. */
export interface Built {
  installer: string;
  apk: string;
}

export function buildApps(
  root: string,
  machine: Machine,
  tools: Tools,
  version: string,
): Built {
  const built = {
    installer: join(
      root,
      `apps/windows/src-tauri/target/release/bundle/nsis/OpenMic_${version}_x64-setup.exe`,
    ),
    apk: join(
      root,
      "apps/android/app/build/outputs/apk/release/app-release-unsigned.apk",
    ),
  };
  // So that one of an earlier build is never taken for one of now.
  for (const file of Object.values(built)) rmSync(file, { force: true });

  machine.log("\nBuilding the Android app...");
  runOrStop(
    machine,
    {
      command: "pnpm",
      args: ["--filter", "@openmic/core", "build"],
      terminal: true,
    },
    "The build of the core failed.",
  );
  runOrStop(
    machine,
    {
      command: process.execPath,
      args: [
        join(root, "apps/android/gradle.ts"),
        "assembleRelease",
        // Reads the APK, and fails if anything of `src/fake` is in it.
        "checkNothingFakeInRelease",
      ],
      terminal: true,
    },
    "The build of the Android app failed.",
  );
  checkApk(machine, tools, built.apk, version);

  machine.log("\nBuilding the Windows app...");
  runOrStop(
    machine,
    {
      command: process.execPath,
      args: [
        tools.tauri,
        "build",
        "--bundles",
        "nsis",
        "--ci",
        "--",
        "--locked",
      ],
      cwd: join(root, "apps/windows"),
      terminal: true,
    },
    "The build of the Windows app failed.",
  );
  checkInstaller(
    built.installer,
    join(root, "apps/windows/src-tauri/target/release/openmic.exe"),
    version,
  );
  return built;
}

function checkApk(
  machine: Machine,
  tools: Tools,
  apk: string,
  version: string,
): void {
  if (!existsSync(apk)) throw new Error(`The build did not make ${apk}`);
  const manifest = runOrStop(
    machine,
    { command: tools.aapt2, args: ["dump", "badging", apk] },
    "Could not read the APK.",
  );
  const wanted = `package: name='${ANDROID_ID}' versionCode='${String(versionCode(version))}' versionName='${version}'`;
  const [found = ""] = manifest.split("\n");
  if (!found.startsWith(`${wanted} `)) {
    throw new Error(`The APK is not the released one: it has ${found}`);
  }
  if (manifest.includes("application-debuggable")) {
    throw new Error("The APK is one for development.");
  }
}

function checkInstaller(installer: string, app: string, version: string): void {
  // The app is compressed inside the installer, so it is read before.
  for (const file of [installer, app]) {
    if (!existsSync(file)) throw new Error(`The build did not make ${file}`);
    const exe = readFileSync(file);
    const found = ["ProductName", "ProductVersion"].map((name) =>
      resourceText(exe, name),
    );
    if (found.join(" ") !== `${WINDOWS_NAME} ${version}`) {
      throw new Error(`${file} is not OpenMic ${version}: ${found.join(" ")}`);
    }
  }
  if (!readFileSync(installer, "latin1").includes('level="asInvoker"')) {
    throw new Error("The installer asks for an administrator.");
  }
}

/** A text of the version resource of a program, which is in UTF-16. */
function resourceText(exe: Buffer, name: string): string {
  const key = Buffer.from(`${name}\0`, "utf16le");
  // The code of the app has the same words, out of the resource.
  const resource = exe.indexOf(Buffer.from("VS_VERSION_INFO", "utf16le"));
  let at = exe.indexOf(key, resource);
  if (resource === -1 || at === -1) return "(none)";
  at += key.length;
  // Zeros align the value.
  while (at + 1 < exe.length && exe.readUInt16LE(at) === 0) at += 2;
  let end = at;
  while (end + 1 < exe.length && exe.readUInt16LE(end) !== 0) end += 2;
  return exe.toString("utf16le", at, end);
}

/**
 * Signs copies of the apps in the folder, and checks them. Gives the signature of
 * the installer.
 */
export function signApps(
  machine: Machine,
  tools: Tools,
  signer: Signer,
  built: Built,
  files: Built,
  certificate: string,
): string {
  copyFileSync(built.installer, files.installer);
  const signature = signer.signForUpdater(files.installer);

  signer.signApk(built.apk, files.apk, ["--debuggable-apk-permitted", "false"]);
  const report = runOrStop(
    machine,
    apksigner(tools, ["verify", "--print-certs", files.apk]),
    "The signature of the APK is not valid.",
  );
  const found = [
    ...report.matchAll(/certificate SHA-256 digest: ([0-9a-f]{64})/g),
  ].map(([, digest]) => digest);
  if (found.length === 0 || found.some((digest) => digest !== certificate)) {
    throw new Error(`The APK has another certificate: ${found.join(", ")}`);
  }
  return signature;
}
