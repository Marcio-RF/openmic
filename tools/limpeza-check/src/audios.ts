import { readdir, readFile } from "node:fs/promises";
import { basename, extname, join, parse } from "node:path";
import { parseFile } from "music-metadata";
import type { AudioFile } from "./groq.ts";
import { isOgg, oggOpusDurationMs } from "./ogg.ts";
import type { Audio } from "./run.ts";

const EXTENSIONS = new Set([".flac", ".m4a", ".mp3", ".ogg", ".wav"]);

/** The audio with the name of the case. Null if there is none. */
export async function findAudio(
  folder: string | null,
  id: string,
): Promise<Audio | null> {
  if (folder === null) return null;
  const files = await readdir(folder).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  });
  const file = files.find(
    (name) =>
      parse(name).name === id && EXTENSIONS.has(extname(name).toLowerCase()),
  );
  if (file === undefined) return null;

  const ref = join(folder, file);
  return { ref, durationMs: await durationOf(ref) };
}

/**
 * A line for each of the chosen cases, with its audio, and one for each file of
 * the folder that is the audio of no case at all.
 */
export async function listAudios(
  folder: string,
  chosen: readonly string[],
  all: readonly string[],
): Promise<string[]> {
  const lines: string[] = [];
  const unmatched = new Set(await readdir(folder));
  for (const id of all) {
    const audio = await findAudio(folder, id);
    if (audio !== null) unmatched.delete(basename(audio.ref));
    if (chosen.includes(id)) lines.push(`${id}: ${describe(audio)}`);
  }
  return [
    ...lines,
    ...[...unmatched].map((file) => `warning: ${file} matches no case`),
  ];
}

function describe(audio: Audio | null): string {
  if (audio === null) return "no audio";
  const { ref, durationMs } = audio;
  const length =
    durationMs === null
      ? "of unknown length"
      : `${(durationMs / 1000).toFixed(1)} s`;
  return `${basename(ref)}, ${length}`;
}

/** Null when the file does not say: Groq may still take it. */
async function durationOf(path: string): Promise<number | null> {
  const opusMs = oggOpusDurationMs(await readFile(path));
  if (opusMs !== null) return opusMs;
  const metadata = await parseFile(path, { duration: true }).catch(() => null);
  const seconds = metadata?.format.duration;
  return seconds ? Math.round(seconds * 1000) : null;
}

/**
 * The file as Groq gets it. Some apps save Ogg with the name `.m4a`, so the
 * extension follows the content.
 */
export async function readAudio(path: string): Promise<AudioFile> {
  const bytes = await readFile(path);
  const { name, ext } = parse(path);
  return {
    fileName: `${name}${isOgg(bytes) ? ".ogg" : ext}`,
    bytes: new Uint8Array(bytes),
  };
}
