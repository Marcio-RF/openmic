import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { runOrStop, type Machine } from "./machine.ts";

/** The programs that are not in the PATH. */
export interface Tools {
  java: string;
  keytool: string;
  apksigner: string;
  aapt2: string;
  tauri: string;
}

export function findTools(root: string, machine: Machine): Tools {
  const tools = {
    java: join(folderIn(machine, "JAVA_HOME"), "bin", "java.exe"),
    keytool: join(folderIn(machine, "JAVA_HOME"), "bin", "keytool.exe"),
    ...buildTools(folderIn(machine, "ANDROID_HOME")),
    tauri: join(root, "apps/windows/node_modules/@tauri-apps/cli/tauri.js"),
  };
  const missing = Object.values(tools).filter((file) => !existsSync(file));
  if (missing.length > 0) {
    throw new Error(`These programs are missing: ${missing.join(", ")}`);
  }
  return tools;
}

function folderIn(machine: Machine, variable: string): string {
  const folder = machine.env[variable];
  if (!folder) throw new Error(`Set ${variable}: see "The Android app".`);
  return folder;
}

/** Those of the newest version that is installed. */
function buildTools(sdk: string): Pick<Tools, "apksigner" | "aapt2"> {
  const all = join(sdk, "build-tools");
  const newest = (existsSync(all) ? readdirSync(all) : [])
    .filter((name) => /^[\d.]+$/.test(name))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .at(-1);
  const folder = join(all, newest ?? "");
  return {
    apksigner: join(folder, "lib", "apksigner.jar"),
    aapt2: join(folder, "aapt2.exe"),
  };
}

/** `apksigner` as a jar: its .bat would need the shell. */
export function apksigner(
  tools: Tools,
  args: string[],
): { command: string; args: string[] } {
  return {
    command: tools.java,
    args: [
      "--enable-native-access=ALL-UNNAMED",
      "-jar",
      tools.apksigner,
      ...args,
    ],
  };
}

/** Gives the output of git. */
export function git(machine: Machine, ...args: string[]): string {
  return runOrStop(
    machine,
    { command: "git", args },
    `"git ${args.join(" ")}" failed.`,
  );
}
