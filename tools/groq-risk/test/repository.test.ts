import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { refuseSameRepository } from "../src/repository.ts";

let root: string;
const folder = async (...path: string[]) => {
  const created = join(root, ...path);
  await mkdir(created, { recursive: true });
  return created;
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "groq-risk-"));
  await folder("repo", ".git");
});
afterEach(() => rm(root, { recursive: true }));

test("refuses audios anywhere in the tool's repository", async () => {
  const tool = await folder("repo", "tools", "src");
  await expect(
    refuseSameRepository(await folder("repo", "my", "audios"), tool),
  ).rejects.toThrow("inside this repository");
  await expect(
    refuseSameRepository(join(root, "repo"), tool),
  ).rejects.toThrow("inside this repository");
});

test("accepts a folder outside it, even with a similar name", async () => {
  const tool = await folder("repo", "tools");
  await refuseSameRepository(await folder("repo-audios"), tool);
});

test("accepts a folder in another repository", async () => {
  const tool = await folder("repo", "tools");
  await folder("other", ".git");
  await refuseSameRepository(await folder("other", "audios"), tool);
});

test("a worktree and its main checkout are the same repository", async () => {
  const gitDir = await folder("repo", ".git", "worktrees", "w");
  await writeFile(join(gitDir, "commondir"), "../..\n");
  const tool = await folder("w", "tools");
  await writeFile(join(root, "w", ".git"), `gitdir: ${gitDir}\n`);

  await expect(
    refuseSameRepository(await folder("repo", "audios"), tool),
  ).rejects.toThrow("inside this repository");
});
