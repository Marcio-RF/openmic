import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** A file in the folders that changed after `file`, if there is one. */
export function newerThan(file: string, folders: string[]): string | undefined {
  const { mtimeMs } = statSync(file);
  return folders
    .flatMap((folder) =>
      readdirSync(folder, { recursive: true, withFileTypes: true }),
    )
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .find((path) => statSync(path).mtimeMs > mtimeMs);
}
