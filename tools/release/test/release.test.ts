import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Request } from "../src/args.ts";
import { release } from "../src/release.ts";
import { exe, FakeMachine, PASSWORD, THEIRS } from "./fake-machine.ts";
import { DEBUG_CERTIFICATE } from "./fixtures.ts";

let machine: FakeMachine;
beforeEach(() => {
  machine = new FakeMachine();
});
afterEach(() => {
  machine.delete();
});

const run = (command: Request["command"], version = "0.1.0") => {
  const { root, keys, out } = machine;
  release(root, { command, version, keys, out }, machine);
};
const fails = () => ({ status: 1, stdout: "", stderr: "it broke" });

/** What a run left where others see it. */
const published = () => ({
  localTags: [...machine.localTags.keys()],
  remoteTags: [...machine.remoteTags.keys()],
  drafts: [...machine.drafts.keys()],
});
const NOTHING = { localTags: [], remoteTags: [], drafts: [] };

/** The commands that change something outside this PC, or the tags. */
const WRITES = /^(git (tag --annotate|push)|gh release)/;
const SLOW = /^(pnpm check|node (gradle|tauri)\.(ts|js) (assemble|build))/;

describe("a draft", () => {
  test("has the tag, the two apps, latest.json and the notes", () => {
    run("draft");

    expect(published()).toEqual({
      localTags: ["v0.1.0"],
      remoteTags: ["v0.1.0"],
      drafts: ["v0.1.0"],
    });
    expect(machine.drafts.get("v0.1.0")).toEqual([
      "OpenMic_0.1.0_x64-setup.exe",
      "OpenMic_0.1.0.apk",
      "latest.json",
    ]);
    const create = machine.calls.find(({ args }) => args[1] === "create");
    expect(create?.args).toContain("--draft");
    expect(create?.args).toContain(join(machine.root, "docs/install-notes.md"));
  });

  test("is never published", () => {
    run("draft");

    const all = machine.commands.filter((line) => line.startsWith("gh"));
    expect(all.filter((line) => /edit|--draft=false|PATCH/.test(line))).toEqual(
      [],
    );
    expect(
      all.filter((line) => line.startsWith("gh release create")),
    ).toHaveLength(1);
  });

  test("goes from what is quick to refuse to what others see", () => {
    run("draft");

    const order = [
      "git fetch",
      "pnpm --filter @openmic/core released check 0.1.0",
      "node tauri.js signer sign",
      "java --enable-native-access=ALL-UNNAMED -jar apksigner.jar sign",
      "pnpm check",
      "node gradle.ts assembleRelease checkNothingFakeInRelease",
      "node tauri.js build --bundles nsis",
      "java --enable-native-access=ALL-UNNAMED -jar apksigner.jar verify",
      "git tag --annotate v0.1.0",
      "git push origin refs/tags/v0.1.0",
      "gh release create v0.1.0",
    ].map((start) =>
      machine.commands.findIndex((line) => line.startsWith(start)),
    );
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  test("latest.json has what each app reads, for the Release once published", () => {
    run("draft");

    const [folder = ""] = readdirSync(machine.out);
    const read = (name: string) =>
      readFileSync(join(machine.out, folder, name), "utf8");
    const base =
      "https://github.com/Marcio-RF/openmic/releases/download/v0.1.0";
    expect(JSON.parse(read("latest.json"))).toEqual({
      version: "0.1.0",
      platforms: {
        "windows-x86_64": {
          signature: read("OpenMic_0.1.0_x64-setup.exe.sig"),
          url: `${base}/OpenMic_0.1.0_x64-setup.exe`,
        },
      },
      android: { url: `${base}/OpenMic_0.1.0.apk` },
    });
  });
});

describe("refuses before anything slow, and with no tag nor Release", () => {
  const refusals: [string, (on: FakeMachine) => void, string][] = [
    ["a change without a commit", (on) => (on.changes = " M a.ts"), "a.ts"],
    ["another branch", (on) => (on.branch = "topic"), '"topic"'],
    ["a main behind GitHub", (on) => (on.originMain = "2222"), "pull or push"],
    ["another origin", (on) => (on.originUrl = "x/fork.git"), "x/fork.git"],
    ["a tag here", (on) => on.localTags.set("v0.1.0", THEIRS), "a tag here"],
    [
      "a tag on GitHub",
      (on) => on.remoteTags.set("v0.1.0", THEIRS),
      "tag on GitHub",
    ],
    ["a draft", (on) => on.drafts.set("v0.1.0", []), "a Release or a draft"],
    ["an account that only reads", (on) => (on.canPush = "false"), "account"],
    ["gh signed out", (on) => on.failing.set("gh", fails), "gh auth status"],
    ["no network", (on) => on.failing.set("git fetch", fails), "it broke"],
    [
      "a sample that is not valid",
      (on) => on.failing.set("pnpm --filter @openmic/core released", fails),
      "sample of 0.1.0",
    ],
    [
      "another version in package.json",
      (on) => {
        on.write("repository/package.json", '{ "version": "0.2.0" }');
      },
      "0.2.0",
    ],
    ["no terminal", (on) => (on.hasTerminal = false), "terminal"],
    ["another system", (on) => (on.platform = "linux-x64"), "on Windows"],
    ["no Android SDK", (on) => delete on.env["ANDROID_HOME"], "ANDROID_HOME"],
    ["keys in a repository", (on) => on.gitFolders.push(on.keys), "--keys"],
    ["files in a repository", (on) => on.gitFolders.push(on.folder), "--out"],
    [
      "a folder that git refuses to read",
      (on) =>
        on.failing.set("git -C", () => ({
          status: 128,
          stdout: "",
          stderr: "fatal: detected dubious ownership in repository",
        })),
      "dubious ownership",
    ],
    [
      "no git",
      (on) =>
        on.failing.set("git -C", () => ({
          status: null,
          stdout: "",
          stderr: "spawnSync git ENOENT",
        })),
      "ENOENT",
    ],
    ["the debug key", (on) => (on.certificate = DEBUG_CERTIFICATE), "debug"],
    ["a wrong password", (on) => (on.mistakes = 3), "wrong password"],
  ];
  test.each(refusals)("%s", (_, change, message) => {
    change(machine);
    const before = published();

    expect(() => {
      run("draft");
    }).toThrow(message);

    expect(machine.commands.filter((line) => SLOW.test(line))).toEqual([]);
    expect(machine.commands.filter((line) => WRITES.test(line))).toEqual([]);
    expect(published()).toEqual(before);
  });

  test.each([
    "openmic-release.jks",
    "openmic-updater.key",
    "openmic-updater.key.pub",
  ])("a folder without %s", (name) => {
    const keys = join(machine.folder, "other");
    for (const other of [
      "openmic-release.jks",
      "openmic-updater.key",
      "openmic-updater.key.pub",
    ]) {
      if (other !== name) machine.write(`other/${other}`);
    }

    expect(() => {
      const { root, out } = machine;
      release(root, { command: "draft", version: "0.1.0", keys, out }, machine);
    }).toThrow(join(keys, name));
    expect(machine.calls).toEqual([]);
  });

  test("a version with a tag, and says where the README tells how to undo one", () => {
    machine.remoteTags.set("v0.1.0", THEIRS);

    expect(() => {
      run("draft");
    }).toThrow('see "To undo a draft by hand" in the README');
  });

  test("a version that is not one", () => {
    expect(() => {
      run("draft", "v0.1.0");
    }).toThrow("is not a version");
    expect(machine.calls).toEqual([]);
  });
});

describe("with the apps not right, there is no tag nor Release", () => {
  const failures: [string, (on: FakeMachine) => void, string][] = [
    ["pnpm check fails", (on) => on.failing.set("pnpm check", fails), "check"],
    [
      "the Android build, or the search of the fake variant, fails",
      (on) => on.failing.set("node gradle.ts", fails),
      "Android app failed",
    ],
    [
      "the Windows build fails",
      (on) => on.failing.set("node tauri.js build", fails),
      "Windows app failed",
    ],
    [
      "the APK is of the dev variant",
      (on) => (on.apk = on.apk.replace("openmic'", "openmic.dev'")),
      "openmic.dev",
    ],
    [
      "the APK is of the fake variant",
      (on) => (on.apk = on.apk.replace("openmic'", "openmic.fake'")),
      "openmic.fake",
    ],
    [
      "the APK has another versionCode",
      (on) => (on.apk = on.apk.replace("'1000'", "'1'")),
      "versionCode='1'",
    ],
    [
      "the APK has another version",
      (on) => (on.apk = on.apk.replace("'0.1.0'", "'0.0.9'")),
      "versionName='0.0.9'",
    ],
    [
      "the APK is debuggable",
      (on) => (on.apk += "application-debuggable\n"),
      "for development",
    ],
    [
      "the APK has another certificate",
      (on) => (on.apkDigest = "0".repeat(64)),
      "another certificate",
    ],
    [
      "the signature of the APK is not valid",
      (on) =>
        on.failing.set(
          "java --enable-native-access=ALL-UNNAMED -jar apksigner.jar verify",
          fails,
        ),
      "not valid",
    ],
    [
      "the installer is of the dev variant",
      (on) => (on.installer = exe("OpenMic Dev", "0.1.0")),
      "OpenMic Dev",
    ],
    [
      "the app inside the installer has an older version",
      (on) => (on.app = exe("OpenMic", "0.0.9")),
      "openmic.exe is not OpenMic 0.1.0",
    ],
    [
      "the installer asks for an administrator",
      (on) => (on.installer = exe("OpenMic", "0.1.0", "requireAdministrator")),
      "administrator",
    ],
    [
      "a file changes while the apps are made",
      (on) =>
        on.failing.set("node tauri.js build", () => {
          on.changes = " M a.ts";
          return undefined;
        }),
      "a.ts",
    ],
    [
      "a commit enters while the apps are made",
      (on) =>
        on.failing.set("node tauri.js build", () => {
          on.head = "2222";
          return undefined;
        }),
      "main changed",
    ],
  ];
  test.each(failures)("%s", (_, change, message) => {
    change(machine);

    expect(() => {
      run("draft");
    }).toThrow(message);

    expect(machine.commands.filter((line) => WRITES.test(line))).toEqual([]);
    expect(published()).toEqual(NOTHING);
  });

  test("an APK of an earlier build is not taken for this one", () => {
    machine.write(
      "repository/apps/android/app/build/outputs/apk/release/app-release-unsigned.apk",
      "an old APK",
    );
    machine.failing.set("node gradle.ts", () => ({
      status: 0,
      stdout: "",
      stderr: "",
    }));

    expect(() => {
      run("draft");
    }).toThrow("did not make");
  });
});

describe("when GitHub fails, what was made is taken away", () => {
  const draftOf = (names: string[]) => () => {
    machine.drafts.set("v0.1.0", names);
    return undefined;
  };
  test.each<[string, () => void]>([
    ["the push", () => machine.failing.set("git push origin refs", fails)],
    [
      "the push, after the tag arrived",
      () =>
        machine.failing.set("git push origin refs", () => {
          for (const [tag, object] of machine.localTags)
            machine.remoteTags.set(tag, object);
          return fails();
        }),
    ],
    ["the draft", () => machine.failing.set("gh release create", fails)],
    [
      "a file of the draft",
      () =>
        machine.failing.set("gh release create", () => {
          machine.drafts.set("v0.1.0", ["latest.json"]);
          return fails();
        }),
    ],
    [
      "a file that is missing in the draft",
      () => machine.failing.set("gh release view", draftOf(["latest.json"])),
    ],
  ])("%s", (_, change) => {
    change();

    expect(() => {
      run("draft");
    }).toThrow("This run left no tag and no Release");

    expect(published()).toEqual(NOTHING);
  });

  test("and what cannot be undone is said, with the command", () => {
    machine.failing.set("gh release create", fails);
    machine.failing.set("git push origin --delete", fails);

    expect(() => {
      run("draft");
    }).toThrow(
      "Undo the rest by hand, before another try:\ngit push origin --delete refs/tags/v0.1.0",
    );

    expect(published()).toEqual({ ...NOTHING, remoteTags: ["v0.1.0"] });
  });

  test("and a draft that is still there after that is said too", () => {
    machine.failing.set("gh release view", fails);
    // GitHub may have two drafts of one tag, and one goes at a time.
    machine.failing.set("gh release delete", () => ({
      status: 0,
      stdout: "",
      stderr: "",
    }));

    expect(() => {
      run("draft");
    }).toThrow(
      "Undo the rest by hand, before another try:\ngh release delete v0.1.0 --repo Marcio-RF/openmic --yes",
    );
  });
});

describe("when another run makes the same version at the same time", () => {
  test("its tags and its Release stay", () => {
    machine.failing.set("git tag --annotate", () => {
      machine.localTags.set("v0.1.0", THEIRS);
      machine.remoteTags.set("v0.1.0", THEIRS);
      machine.drafts.set("v0.1.0", []);
      return undefined;
    });

    expect(() => {
      run("draft");
    }).toThrow("already exists");

    expect(published()).toEqual({
      localTags: ["v0.1.0"],
      remoteTags: ["v0.1.0"],
      drafts: ["v0.1.0"],
    });
  });

  test("its tag on GitHub stays, and the one that was made here goes", () => {
    machine.failing.set("git push origin refs", () => {
      machine.remoteTags.set("v0.1.0", THEIRS);
      return undefined;
    });

    expect(() => {
      run("draft");
    }).toThrow("already exists");

    expect(published()).toEqual({ ...NOTHING, remoteTags: ["v0.1.0"] });
  });
});

describe("the files without a Release", () => {
  test("are signed, from any branch, and no name is one of a Release", () => {
    machine.branch = "topic";
    machine.changes = " M a.ts";
    machine.originMain = "2222";
    run("build");

    const [folder = ""] = readdirSync(machine.out);
    expect(folder).toBe("0.1.0-20270131-102030-not-released");
    expect(readdirSync(join(machine.out, folder)).sort()).toEqual([
      "NOT-RELEASED-OpenMic_0.1.0.apk",
      "NOT-RELEASED-OpenMic_0.1.0_x64-setup.exe",
      "NOT-RELEASED-OpenMic_0.1.0_x64-setup.exe.sig",
      "NOT-RELEASED-latest.json",
    ]);
    expect(machine.lines.join("\n")).toContain("NO RELEASE WAS MADE");
  });

  test("never talk to GitHub nor make a tag, even with one already there", () => {
    machine.remoteTags.set("v0.1.0", THEIRS);
    run("build");

    expect(
      machine.commands.filter((line) =>
        /^(gh|git (fetch|push|ls-remote|tag|remote))/.test(line),
      ),
    ).toEqual([]);
  });
});

describe("the passwords", () => {
  const SIGNS = / (signer )?sign /;

  test("are only typed in the tools that sign", () => {
    // Someone may have left it there, and the tool would use it without asking.
    machine.env["TAURI_SIGNING_PRIVATE_KEY_PASSWORD"] = PASSWORD;
    machine.env["tauri_private_key_password"] = PASSWORD;
    machine.env["ORG_GRADLE_PROJECT_android.injected.signing.key.password"] =
      PASSWORD;
    run("draft");

    const signing = machine.calls.filter((_, at) =>
      SIGNS.test(machine.commands[at] ?? ""),
    );
    // Each one to try the key, and then to sign.
    expect(signing).toHaveLength(4);
    for (const { terminal, args } of signing) {
      expect(terminal).toBe(true);
      expect(args.filter((arg) => /pass|^-p|^-k/i.test(arg))).toEqual([]);
    }
    expect(JSON.stringify(machine.calls)).not.toContain(PASSWORD);
    expect(machine.lines.join("\n")).not.toContain(PASSWORD);
    const files = readdirSync(machine.folder, {
      recursive: true,
      withFileTypes: true,
    }).filter((entry) => entry.isFile());
    for (const { parentPath, name } of files)
      expect(readFileSync(join(parentPath, name), "utf8")).not.toContain(
        PASSWORD,
      );
  });

  test("a mistake does not cost the builds", () => {
    machine.failing.set("node tauri.js build", () => {
      machine.mistakes = 2;
      return undefined;
    });
    run("draft");

    expect(machine.drafts.has("v0.1.0")).toBe(true);
    expect(
      machine.commands.filter((line) => line.startsWith("node tauri.js build")),
    ).toHaveLength(1);
  });

  test("Ctrl+C does not ask again", () => {
    machine.failing.set("node tauri.js signer", () => ({
      status: 0xc000013a,
      stdout: "",
      stderr: "",
    }));

    expect(() => {
      run("draft");
    }).toThrow("It was stopped");
    expect(machine.commands.filter((line) => SIGNS.test(line))).toHaveLength(1);
  });

  test("the keys stay where they are, and are not shown", () => {
    run("draft");

    expect(
      readdirSync(machine.folder, { recursive: true, encoding: "utf8" })
        .filter((path) => /\.(jks|key)$/.test(path))
        .sort(),
    ).toEqual([
      join("keys", "openmic-release.jks"),
      join("keys", "openmic-updater.key"),
    ]);
    expect(machine.lines.join("\n")).not.toContain("a secret");
  });
});
