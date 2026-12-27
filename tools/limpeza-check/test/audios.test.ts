import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { findAudio, listAudios, readAudio } from "../src/audios.ts";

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

/** One page of an Ogg stream. A position of -1 means that no packet ends in it. */
function oggPage(position: number, data: Buffer): Buffer {
  const header = Buffer.alloc(28);
  header.write("OggS", 0, "ascii");
  header.writeBigInt64LE(BigInt(position), 6);
  header.writeUInt8(1, 26);
  header.writeUInt8(data.length, 27);
  return Buffer.concat([header, data]);
}

/** Opus of 2 s that starts 80 ms in, as a phone records it. */
function opus(...lastPages: Buffer[]): Buffer {
  const head = Buffer.alloc(19);
  head.write("OpusHead", 0, "ascii");
  head.writeUInt8(1, 8);
  head.writeUInt8(1, 9);
  head.writeUInt16LE(3_840, 10);
  head.writeUInt32LE(48_000, 12);
  return Buffer.concat([
    oggPage(0, head),
    oggPage(0, Buffer.from("OpusTags\0\0\0\0\0\0\0\0", "latin1")),
    oggPage(99_840, Buffer.alloc(10)),
    ...lastPages,
  ]);
}

test("an Ogg that ends with an empty page still says how long it is", async () => {
  const last = oggPage(-1, Buffer.alloc(0));
  await writeFile(join(folder, "curto.m4a"), opus(last));
  expect((await findAudio(folder, "curto"))?.durationMs).toBe(2000);
});

test("an audio without a readable duration is found all the same", async () => {
  await writeFile(join(folder, "curto.wav"), "not an audio");
  expect(await findAudio(folder, "curto")).toEqual({
    ref: join(folder, "curto.wav"),
    durationMs: null,
  });
});

test("the name that Groq gets has the extension of what the file is", async () => {
  await writeFile(join(folder, "curto.m4a"), opus());
  await writeFile(join(folder, "longo.wav"), wav(1));

  const names = await Promise.all(
    ["curto.m4a", "longo.wav"].map(
      async (file) => (await readAudio(join(folder, file))).fileName,
    ),
  );
  expect(names).toEqual(["curto.ogg", "longo.wav"]);
});

test("the list has the audio of each case, how long it is and what has no case", async () => {
  await writeFile(join(folder, "curto.wav"), wav(2));
  await writeFile(join(folder, "estranho.wav"), "not an audio");
  // Two extensions: its name is not that of the case.
  await writeFile(join(folder, "dicionario.m4a.ogg"), opus());

  const list = await listAudios(
    folder,
    ["curto", "estranho", "dicionario"],
    ["curto", "estranho", "dicionario", "ingles"],
  );

  expect(list).toEqual([
    "curto: curto.wav, 2.0 s",
    "estranho: estranho.wav, of unknown length",
    "dicionario: no audio",
    "warning: dicionario.m4a.ogg matches no case",
  ]);
});

test("the audio of a case that was not chosen is not a file without a case", async () => {
  await writeFile(join(folder, "curto.wav"), wav(2));
  expect(await listAudios(folder, ["longo"], ["curto", "longo"])).toEqual([
    "longo: no audio",
  ]);
});
