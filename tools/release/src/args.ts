import { parseArgs } from "node:util";

export const usage = `Usage: node tools/release/src/main.ts <build|draft> <version> [options]

  build   Makes the two signed apps in a folder, to try them. No tag, no Release
          and no call to GitHub.
  draft   From a clean and updated main: checks everything, makes the two signed
          apps, the tag and the draft of the Release. A person publishes it.

  <version>        The one in package.json, such as 0.1.0.
  --keys <folder>  Where the keys are. By default, C:\\dev\\openmic-keys
  --out <folder>   Where the files go. By default, C:\\dev\\openmic-builds

The tools that sign ask for the passwords here, in this terminal.`;

export interface Request {
  command: "build" | "draft";
  version: string;
  keys: string;
  out: string;
}

export function parseCommandLine(args: string[]): Request {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      keys: { type: "string", default: "C:\\dev\\openmic-keys" },
      out: { type: "string", default: "C:\\dev\\openmic-builds" },
    },
  });
  const [command, version, ...others] = positionals;
  if (command !== "build" && command !== "draft") {
    throw new Error("Say what to make: build or draft.");
  }
  if (version === undefined || others.length > 0) {
    throw new Error("Give one version.");
  }
  return { command, version, ...values };
}
