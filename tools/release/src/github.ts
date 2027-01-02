import { basename } from "node:path";
import { REPOSITORY } from "./latest-json.ts";
import { runOrStop, type Machine } from "./machine.ts";
import { git } from "./tools.ts";

const REPO = ["--repo", REPOSITORY];

/** Refuses anything but an updated `main`, and gives its commit. */
export function checkMain(machine: Machine): string {
  const origin = git(machine, "remote", "get-url", "origin");
  if (!/github\.com[:/]marcio-rf\/openmic(\.git)?$/i.test(origin)) {
    throw new Error(`origin is not ${REPOSITORY}: ${origin}`);
  }
  const branch = git(machine, "branch", "--show-current");
  if (branch !== "main") {
    throw new Error(`A Release is made from main, and this is "${branch}".`);
  }
  const commit = git(machine, "rev-parse", "HEAD");
  checkUnchanged(machine, commit);
  const main = "refs/remotes/origin/main";
  git(machine, "fetch", "--no-tags", "origin", `+refs/heads/main:${main}`);
  if (git(machine, "rev-parse", main) !== commit) {
    throw new Error("main is not the one of GitHub: pull or push first.");
  }
  return commit;
}

/** Refuses files that are not in the commit, or another commit. */
export function checkUnchanged(machine: Machine, commit: string): void {
  const changes = git(machine, "status", "--porcelain");
  if (changes !== "") {
    throw new Error(`main has changes that are not in a commit:\n${changes}`);
  }
  if (git(machine, "rev-parse", "HEAD") !== commit) {
    throw new Error("main changed while the apps were made.");
  }
}

/** Refuses a version that already has a tag or a Release, even a draft. */
export function checkNotReleased(machine: Machine, tag: string): void {
  const canPush = gh(
    machine,
    "api",
    `repos/${REPOSITORY}`,
    "--jq",
    ".permissions.push",
  );
  if (canPush !== "true") {
    throw new Error(`The account of gh cannot write in ${REPOSITORY}.`);
  }
  const places = [
    git(machine, "tag", "--list", tag) !== "" && "a tag here",
    remoteTag(machine, tag) !== "" && "a tag on GitHub",
    hasRelease(machine, tag) && "a Release or a draft",
  ].filter((place) => place !== false);
  if (places.length > 0) {
    throw new Error(
      `${tag} already has ${places.join(" and ")}. If nobody published it, see "To undo a draft by hand" in the README.`,
    );
  }
}

/** The README has them too, for a run that was killed. */
export function undoCommands(tag: string) {
  return {
    draft: `gh release delete ${tag} --repo ${REPOSITORY} --yes`,
    remoteTag: `git push origin --delete refs/tags/${tag}`,
    localTag: `git tag --delete ${tag}`,
  };
}

/**
 * Makes the tag, and then the draft. GitHub only makes the tag of a draft when it
 * is published, and from what `main` is by then, so it is pushed here before. If
 * anything fails, it takes away what it made, and nothing of another run. Gives the
 * address of the draft.
 */
export function createDraft(
  machine: Machine,
  {
    version,
    commit,
    notes,
    files,
  }: { version: string; commit: string; notes: string; files: string[] },
): string {
  const tag = `v${version}`;
  const title = `OpenMic ${version}`;
  const byHand = undoCommands(tag);
  /** For what this run started, the last one first. */
  const undo: { byHand: string; run: () => void }[] = [];
  try {
    git(machine, "tag", "--annotate", tag, "--message", title, commit);
    undo.unshift({
      byHand: byHand.localTag,
      run: () => git(machine, "tag", "--delete", tag),
    });

    const object = git(machine, "rev-parse", `refs/tags/${tag}`);
    undo.unshift({
      byHand: byHand.remoteTag,
      run: () => {
        // The push may have failed because someone else's tag is there.
        if (remoteTag(machine, tag) !== object) return;
        git(machine, "push", "origin", "--delete", `refs/tags/${tag}`);
      },
    });
    git(machine, "push", "origin", `refs/tags/${tag}`);

    machine.log("\nSending the files to the draft...");
    undo.unshift({
      byHand: byHand.draft,
      run: () => {
        if (!hasRelease(machine, tag)) return;
        gh(machine, "release", "delete", tag, ...REPO, "--yes");
        // A tag may have more than one draft, and that only deletes one.
        if (hasRelease(machine, tag)) throw new Error("There is another one.");
      },
    });
    const url = gh(
      machine,
      "release",
      "create",
      tag,
      ...REPO,
      "--draft",
      "--verify-tag",
      "--title",
      title,
      "--notes-file",
      notes,
      ...files,
    );
    const draft = gh(
      machine,
      "release",
      "view",
      tag,
      ...REPO,
      "--json",
      "isDraft,assets",
      "--jq",
      "[.isDraft, (.assets[].name)] | @csv",
    );
    const names = files.map((file) => basename(file)).sort();
    const found = draft.replaceAll('"', "").split(",");
    if (found[0] !== "true" || found.slice(1).sort().join() !== names.join()) {
      throw new Error(`The draft is not as it should be: ${draft}`);
    }
    return url;
  } catch (error) {
    const left = undo.filter(({ run }) => {
      try {
        run();
        return false;
      } catch {
        return true;
      }
    });
    throw new Error(
      `${(error as Error).message}\n${
        left.length === 0
          ? "This run left no tag and no Release: you can run it again."
          : `Undo the rest by hand, before another try:\n${left.map((step) => step.byHand).join("\n")}`
      }`,
      { cause: error },
    );
  }
}

/** Its object on GitHub, or nothing if it is not there. */
function remoteTag(machine: Machine, tag: string): string {
  const line = git(machine, "ls-remote", "origin", `refs/tags/${tag}`);
  return line.split("\t")[0] ?? "";
}

/** The drafts count too. */
function hasRelease(machine: Machine, tag: string): boolean {
  return gh(
    machine,
    "api",
    "--paginate",
    `repos/${REPOSITORY}/releases`,
    "--jq",
    ".[].tag_name",
  )
    .split(/\r?\n/)
    .includes(tag);
}

function gh(machine: Machine, ...args: string[]): string {
  return runOrStop(
    machine,
    { command: "gh", args },
    `"gh ${args.slice(0, 2).join(" ")}" failed. "gh auth status" says if it is signed in.`,
  );
}
