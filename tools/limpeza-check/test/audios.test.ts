import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { findAudio } from "../src/audios.ts";

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "limpeza-check-"));
});
afterEach(() => rm(folder, { recursive: true }));

/** Silence, as 8 kHz mono 8-bit WAV. */
function wav(seconds: number): Buffer {
  const size = 8_000 * seconds;
  const file = Buffer.alloc(44 + size, 128);
  file.write("RIFF", 0, "ascii");
  file.writeUInt32LE(36 + size, 4);
  file.write("WAVEfmt ", 8, "ascii");
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20); // PCM
  file.writeUInt16LE(1, 22); // mono
  file.writeUInt32LE(8_000, 24);
  file.writeUInt32LE(8_000, 28);
  file.writeUInt16LE(1, 32);
  file.writeUInt16LE(8, 34);
  file.write("data", 36, "ascii");
  file.writeUInt32LE(size, 40);
  return file;
}

test("finds the audio of a case by its name, with how long it is", async () => {
  await writeFile(join(folder, "curto.WAV"), wav(2));
  await writeFile(join(folder, "curto-outro.wav"), wav(3));

  expect(await findAudio(folder, "curto")).toEqual({
    ref: join(folder, "curto.WAV"),
    durationMs: 2000,
  });
});

test("there is no audio without the file, the folder or a format of Groq", async () => {
  await writeFile(join(folder, "curto.txt"), "");
  expect(await findAudio(folder, "curto")).toBeNull();
  expect(await findAudio(join(folder, "none"), "curto")).toBeNull();
  expect(await findAudio(null, "curto")).toBeNull();
});

test("refuses a file that is not really an audio", async () => {
  await writeFile(join(folder, "curto.wav"), "not an audio");
  await expect(findAudio(folder, "curto")).rejects.toThrow();
});
