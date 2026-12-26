import { readdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseCommandLine, usage, type CommandLine } from "./args.ts";
import { redact } from "./redact.ts";
import { refuseSameRepository } from "./repository.ts";
import { runRiskCheck, type Audio } from "./run.ts";
import { formatSummary } from "./summary.ts";

// What Groq accepts.
const EXTENSIONS = new Set([
  ".flac",
  ".mp3",
  ".mp4",
  ".mpeg",
  ".mpga",
  ".m4a",
  ".ogg",
  ".wav",
  ".webm",
]);

const apiKey = process.env["GROQ_API_KEY"]?.trim() ?? "";
// Only the summary goes to stdout, so that it can be piped or pasted as is.
const log = (line: string) => {
  console.error(line);
};

try {
  await main();
} catch (error) {
  // Only the message, redacted: an unhandled error would print everything.
  const message = error instanceof Error ? error.message : String(error);
  log(redact(message, apiKey));
  process.exitCode = 1;
}

async function main(): Promise<void> {
  let commandLine: CommandLine;
  try {
    commandLine = parseCommandLine(process.argv.slice(2), process.env);
  } catch (error) {
    throw new Error(`${(error as Error).message}\n\n${usage}`, {
      cause: error,
    });
  }
  await refuseSameRepository(commandLine.folder, import.meta.dirname);
  const audios = await findAudios(commandLine);
  if (commandLine.list) return;
  if (apiKey === "") throw new Error("Set GROQ_API_KEY to your Groq key");

  const report = await runRiskCheck(audios, {
    apiKey,
    fetch,
    sleep: (ms) => sleep(ms),
    log,
    transcripts: commandLine.transcripts,
  });
  console.log(formatSummary(report));
}

async function findAudios({ folder, spoken }: CommandLine): Promise<Audio[]> {
  const files = (await readdir(folder))
    .filter((file) => EXTENSIONS.has(extname(file).toLowerCase()))
    .sort();
  if (files.length === 0)
    throw new Error("The folder has no audio Groq accepts");
  for (const number of spoken.keys()) {
    if (number > files.length) {
      throw new Error(
        `--spoken names audio ${String(number)}, which does not exist`,
      );
    }
  }
  return files.map((file, index) => {
    const number = index + 1;
    const languages = spoken.get(number) ?? [];
    log(
      `audio ${String(number)}: ${file} (${languages.join(" + ") || "not declared"})`,
    );
    return {
      number,
      extension: extname(file).toLowerCase(),
      spoken: languages,
      read: async () => new Uint8Array(await readFile(join(folder, file))),
    };
  });
}
