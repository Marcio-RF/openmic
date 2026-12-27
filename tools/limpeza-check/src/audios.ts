import { readdir } from "node:fs/promises";
import { extname, join, parse } from "node:path";
import { parseFile } from "music-metadata";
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
  const { duration } = (await parseFile(ref, { duration: true })).format;
  // The core needs it for the time limit, and the summary for the 30 s.
  if (!duration) throw new Error("The file does not say how long it is");
  return { ref, durationMs: Math.round(duration * 1000) };
}
