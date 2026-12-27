import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { redact } from "@openmic/groq-risk/redact";
import { refuseSameRepository } from "@openmic/groq-risk/repository";
import { parseCommandLine, usage, type CommandLine } from "./args.ts";
import { findAudio, listAudios, readAudio } from "./audios.ts";
import { loadCases, type Case } from "./cases.ts";
import { formatSummary } from "./summary.ts";

const repository = join(import.meta.dirname, "../../..");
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
  const { audios } = commandLine;
  if (audios === null || !existsSync(audios)) {
    log("warning: no folder of audios, so their cases will be skipped");
  } else {
    await refuseSameRepository(audios, import.meta.dirname);
  }
  const all = await loadCases();
  const cases = chosenCases(all, commandLine.cases);
  if (commandLine.list) {
    if (audios === null) throw new Error("Give the folder of audios to list");
    const lines = await listAudios(audios, audioIds(cases), audioIds(all));
    lines.forEach(log);
    return;
  }
  const modelsFile = commandLine.models ?? join(repository, "models.v1.json");
  const json: unknown = JSON.parse(await readFile(modelsFile, "utf8"));

  await buildCore();
  const { parseModels } = await import("@openmic/core");
  const { runCheck } = await import("./run.ts");
  const models = parseModels(json);
  if (apiKey === "") throw new Error("Set GROQ_API_KEY to your Groq key");

  const report = await runCheck(cases, models, {
    apiKey,
    fetch,
    sleep: (ms) => sleep(ms),
    now: () => performance.now(),
    log,
    findAudio: (id) => findAudio(audios, id),
    readAudio,
  });
  console.log(formatSummary(report, basename(modelsFile)));
}

function audioIds(cases: Case[]): string[] {
  return cases
    .filter(({ source }) => source.type === "audio")
    .map(({ id }) => id);
}

function chosenCases(all: Case[], ids: string[]): Case[] {
  const unknown = ids.find((id) => !all.some((each) => each.id === id));
  if (unknown !== undefined) throw new Error(`There is no case ${unknown}`);
  return ids.length === 0 ? all : all.filter(({ id }) => ids.includes(id));
}

/** An old bundle would check a core that is not the one of this checkout. */
async function buildCore(): Promise<void> {
  await promisify(execFile)(process.execPath, ["build.ts"], {
    cwd: join(repository, "packages/core"),
  });
}
