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
    hasRemoteTag(machine, tag) && "a tag on GitHub",
    releasesOf(machine, tag).length > 0 && "a Release or a draft",
  ].filter((place) => place !== false);
  if (places.length > 0) {
    throw new Error(`${tag} already has ${places.join(" and ")}.`);
  }
}

/**
 * Makes the tag, and then the draft. GitHub only makes the tag of a draft when it
 * is published, and from what `main` is by then, so it is pushed here before. If
 * anything fails, it takes away what it made. Gives the address of the draft.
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
  try {
    git(machine, "tag", "--annotate", tag, "--message", title, commit);
    git(machine, "push", "origin", `refs/tags/${tag}`);
    machine.log("\nSending the files to the draft...");
    const url = gh(
      machine,
      ...["release", "create", tag, ...REPO, "--draft", "--verify-tag"],
      ...["--title", title, "--notes-file", notes, ...files],
    );
    const draft = gh(
      machine,
      ...["release", "view", tag, ...REPO, "--json", "isDraft,assets"],
      ...["--jq", "[.isDraft, (.assets[].name)] | @csv"],
    );
    const names = files.map((file) => basename(file)).sort();
    const found = draft.replaceAll('"', "").split(",");
    if (found[0] !== "true" || found.slice(1).sort().join() !== names.join()) {
      throw new Error(`The draft is not as it should be: ${draft}`);
    }
    return url;
  } catch (error) {
    const left = undo(machine, tag);
    throw new Error(
      `${(error as Error).message}\n${
        left.length === 0
          ? "There is no tag and no Release of it: you can run this again."
          : `Undo the rest by hand, before another try:\n${left.join("\n")}`
      }`,
      { cause: error },
    );
  }
}

/** Gives the commands for what it could not undo. */
function undo(machine: Machine, tag: string): string[] {
  const steps = [
    {
      byHand: `gh release delete ${tag} --repo ${REPOSITORY} --yes`,
      run: () => {
        if (releasesOf(machine, tag).length === 0) return;
        gh(machine, "release", "delete", tag, ...REPO, "--yes");
      },
    },
    {
      byHand: `git push origin --delete refs/tags/${tag}`,
      run: () => {
        if (!hasRemoteTag(machine, tag)) return;
        git(machine, "push", "origin", "--delete", `refs/tags/${tag}`);
      },
    },
    {
      byHand: `git tag --delete ${tag}`,
      run: () => {
        if (git(machine, "tag", "--list", tag) === "") return;
        git(machine, "tag", "--delete", tag);
      },
    },
  ];
  return steps.flatMap(({ byHand, run }) => {
    try {
      run();
      return [];
    } catch {
      return [byHand];
    }
  });
}

function hasRemoteTag(machine: Machine, tag: string): boolean {
  return git(machine, "ls-remote", "origin", `refs/tags/${tag}`) !== "";
}

/** The drafts are in this list too, and a tag may have more than one. */
function releasesOf(machine: Machine, tag: string): string[] {
  return gh(
    machine,
    ...["api", "--paginate", `repos/${REPOSITORY}/releases`],
    ...["--jq", ".[].tag_name"],
  )
    .split(/\r?\n/)
    .filter((name) => name === tag);
}

function gh(machine: Machine, ...args: string[]): string {
  return runOrStop(
    machine,
    { command: "gh", args },
    `"gh ${args.slice(0, 2).join(" ")}" failed. "gh auth status" says if it is signed in.`,
  );
}
