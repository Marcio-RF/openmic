/**
 * How long an Ogg Opus file is. Null if it is something else.
 *
 * `music-metadata` takes the position of the last page. Some recorders end the
 * file with an empty page, whose position is -1 as the format asks, and then
 * it gives no duration.
 */
export function oggOpusDurationMs(file: Buffer): number | null {
  const [first] = pagesOf(file);
  if (first?.data.toString("ascii", 0, 8) !== "OpusHead") return null;
  const preSkip = first.data.readUInt16LE(10);
  const end = Math.max(...pagesOf(file).map(({ position }) => position));
  // The positions are always at 48 kHz, whatever the recording had.
  return end > preSkip ? Math.round((end - preSkip) / 48) : null;
}

export function isOgg(file: Buffer): boolean {
  return file.toString("ascii", 0, 4) === "OggS";
}

function pagesOf(file: Buffer): { position: number; data: Buffer }[] {
  const pages = [];
  let start = 0;
  while (start + 27 <= file.length && isOgg(file.subarray(start))) {
    const segments = file.readUInt8(start + 26);
    const dataStart = start + 27 + segments;
    const size = file
      .subarray(start + 27, dataStart)
      .reduce((total, segment) => total + segment, 0);
    pages.push({
      position: Number(file.readBigInt64LE(start + 6)),
      data: file.subarray(dataStart, dataStart + size),
    });
    start = dataStart + size;
  }
  return pages;
}
