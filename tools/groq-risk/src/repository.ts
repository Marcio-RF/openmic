import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

/** Audio is someone's voice, so it must not sit where a commit can pick it up. */
export async function refuseSameRepository(
  audioFolder: string,
  toolFolder: string,
): Promise<void> {
  const repository = await findRepository(toolFolder);
  if (
    repository !== null &&
    repository === (await findRepository(audioFolder))
  ) {
    throw new Error(
      "The audio folder is inside this repository. Move the audios outside it",
    );
  }
}

/** The shared `.git` directory, the same for a checkout and all its worktrees. */
async function findRepository(folder: string): Promise<string | null> {
  let directory = await realpath(folder);
  for (;;) {
    const git = join(directory, ".git");
    const found = await stat(git).catch(() => null);
    if (found?.isDirectory()) return realpath(git);
    if (found?.isFile()) return readGitFile(git);
    const parent = dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
}

/** In a worktree, `.git` is a file that points to its part of the shared one. */
async function readGitFile(file: string): Promise<string> {
  const pointer = await readFile(file, "utf8");
  const gitDir = resolve(dirname(file), pointer.replace(/^gitdir:/, "").trim());
  const common = await readFile(join(gitDir, "commondir"), "utf8").catch(
    () => ".",
  );
  return realpath(resolve(gitDir, common.trim()));
}
