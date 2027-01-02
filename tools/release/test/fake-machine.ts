import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { Call, Machine, Result } from "../src/machine.ts";
import { RELEASE_CERTIFICATE, RELEASE_DIGEST } from "./fixtures.ts";
import { UpdaterKey } from "./updater-key.ts";

/** What the person types. Only the fake tools that sign have it. */
export const PASSWORD = "a password that nobody may see";

const COMMIT = "1111111111111111111111111111111111111111";
/** The object of a tag that the release makes, and that of one of someone else. */
const OURS = "3333333333333333333333333333333333333333";
export const THEIRS = "4444444444444444444444444444444444444444";
const ID = "io.github.marciorf.openmic";

/**
 * A computer with a repository, both keys, and programs that only do what the
 * release needs of them. A test changes it before the release runs.
 */
export class FakeMachine implements Machine {
  readonly folder = mkdtempSync(join(tmpdir(), "openmic-release-test-"));
  readonly root = join(this.folder, "repository");
  readonly keys = join(this.folder, "keys");
  readonly out = join(this.folder, "out");

  platform = "win32-x64";
  hasTerminal = true;
  env: Machine["env"] = {
    JAVA_HOME: join(this.folder, "java"),
    ANDROID_HOME: join(this.folder, "android"),
    PATH: "the path",
  };

  branch = "main";
  changes = "";
  head = COMMIT;
  originUrl = "https://github.com/Marcio-RF/openmic.git";
  originMain = COMMIT;
  /** By name, their objects. */
  localTags = new Map<string, string>();
  remoteTags = new Map<string, string>();
  /** By tag, the names of the files. */
  drafts = new Map<string, string[]>();
  canPush = "true";
  gitFolders: string[] = [];

  apk = `package: name='${ID}' versionCode='1000' versionName='0.1.0' platformBuildVersionName='16'\n`;
  apkDigest = RELEASE_DIGEST;
  certificate = RELEASE_CERTIFICATE;
  installer = exe("OpenMic", "0.1.0");
  app = exe("OpenMic", "0.1.0");
  /** How many times the person types a wrong password. */
  mistakes = 0;

  /** The start of the calls that fail, or what happens in place of them. */
  failing = new Map<string, () => Result | undefined>();

  readonly calls: Call[] = [];
  readonly lines: string[] = [];
  private readonly updaterKey = new UpdaterKey();

  constructor() {
    this.write("repository/package.json", '{ "version": "0.1.0" }');
    this.write("repository/docs/install-notes.md", "The notes");
    this.write("repository/apps/windows/node_modules/@tauri-apps/cli/tauri.js");
    this.write("keys/openmic-release.jks", "a secret keystore");
    this.write("keys/openmic-updater.key", "a secret key");
    this.write("keys/openmic-updater.key.pub", this.updaterKey.publicFile);
    for (const name of ["java.exe", "keytool.exe"])
      this.write(`java/bin/${name}`);
    this.write("android/build-tools/36.0.0/aapt2.exe");
    this.write("android/build-tools/36.0.0/lib/apksigner.jar");
  }

  write(path: string, content: string | Buffer = ""): void {
    const file = join(this.folder, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }

  delete(): void {
    rmSync(this.folder, { recursive: true });
  }

  now = () => new Date(2027, 0, 31, 10, 20, 30);

  log = (line: string) => {
    this.lines.push(line);
  };

  /** Each call in one line, with the name of the program only. */
  get commands(): string[] {
    return this.calls.map(lineOf);
  }

  run = (call: Call): Result => {
    this.calls.push(call);
    const line = lineOf(call);
    for (const [start, instead] of this.failing) {
      if (!line.startsWith(start)) continue;
      const result = instead();
      if (result) return result;
    }
    try {
      return { status: 0, stdout: this.answer(call, line), stderr: "" };
    } catch (error) {
      return { status: 1, stdout: "", stderr: (error as Error).message };
    }
  };

  private answer({ args }: Call, line: string): string {
    const [first = "", second = ""] = args;
    const last = args.at(-1) ?? "";
    const program = line.split(" ")[0];
    if (program === "git") return this.git(args);
    if (program === "gh") return this.gh(args);
    if (program === "pnpm") return "";
    if (program === "keytool") return `Some text\n${this.certificate}\n`;
    if (program === "aapt2") return this.apk;
    if (first.endsWith("gradle.ts")) {
      this.write(
        "repository/apps/android/app/build/outputs/apk/release/app-release-unsigned.apk",
        "an APK",
      );
      return "";
    }
    if (first.endsWith("tauri.js") && second === "build") {
      const target = "repository/apps/windows/src-tauri/target/release";
      this.write(`${target}/openmic.exe`, this.app);
      this.write(
        `${target}/bundle/nsis/OpenMic_0.1.0_x64-setup.exe`,
        this.installer,
      );
      return "";
    }
    if (first.endsWith("tauri.js") && second === "signer") {
      this.askPassword();
      const version = args[args.indexOf("--app-version") + 1] ?? "";
      writeFileSync(
        `${last}.sig`,
        this.updaterKey.sign(
          readFileSync(last),
          `timestamp:1\tfile:${basename(last)}\tversion:${version}`,
        ),
      );
      return "";
    }
    if (program === "java" && args.includes("sign")) {
      this.askPassword();
      const out = args[args.indexOf("--out") + 1] ?? "";
      writeFileSync(out, `signed: ${readFileSync(last, "utf8")}`);
      return "";
    }
    if (program === "java" && args.includes("verify")) {
      return `Signer #1 certificate DN: CN=Invented\nSigner #1 certificate SHA-256 digest: ${this.apkDigest}\n`;
    }
    throw new Error(`The fake has no "${line}"`);
  }

  private askPassword(): void {
    if (this.mistakes > 0) {
      this.mistakes--;
      throw new Error("wrong password");
    }
  }

  private git(args: string[]): string {
    const line = args.join(" ");
    if (args[0] === "-C") {
      if (this.gitFolders.includes(args[1] ?? "")) return "true\n";
      throw new Error(
        "fatal: not a git repository (or any of the parent directories): .git",
      );
    }
    if (line.startsWith("remote get-url")) return this.originUrl;
    if (line === "branch --show-current") return `${this.branch}\n`;
    if (line === "status --porcelain") return this.changes;
    if (line === "rev-parse HEAD") return `${this.head}\n`;
    if (line === "rev-parse refs/remotes/origin/main") return this.originMain;
    if (line.startsWith("describe")) return "1111111-dirty\n";
    if (args[0] === "fetch") return "";
    const tag = (args.at(-1) ?? "").replace("refs/tags/", "");
    if (args[0] === "ls-remote")
      return this.remoteTags.has(tag)
        ? `${this.remoteTags.get(tag) ?? ""}\trefs/tags/${tag}\n`
        : "";
    if (line === `rev-parse refs/tags/${tag}`)
      return `${this.localTags.get(tag) ?? ""}\n`;
    if (line.startsWith("tag --list"))
      return this.localTags.has(tag) ? tag : "";
    if (line.startsWith("tag --delete")) {
      this.localTags.delete(tag);
      return "";
    }
    if (line.startsWith("tag --annotate")) {
      const name = args[2] ?? "";
      if (this.localTags.has(name)) throw new Error("tag already exists");
      this.localTags.set(name, OURS);
      return "";
    }
    if (line.startsWith("push origin --delete")) {
      this.remoteTags.delete(tag);
      return "";
    }
    if (line.startsWith("push origin")) {
      if (this.remoteTags.has(tag)) throw new Error("already exists");
      this.remoteTags.set(tag, this.localTags.get(tag) ?? "");
      return "";
    }
    throw new Error(`The fake git has no "${line}"`);
  }

  private gh(args: string[]): string {
    const line = args.join(" ");
    const tag = args[2] ?? "";
    if (line.startsWith("api --paginate"))
      return [...this.drafts.keys(), "v0.0.9"].join("\n");
    if (line.startsWith("api repos/")) return this.canPush;
    if (line.startsWith("release create")) {
      if (!this.remoteTags.has(tag)) throw new Error("no such tag");
      this.drafts.set(
        tag,
        args.slice(args.indexOf("--notes-file") + 2).map((f) => basename(f)),
      );
      return "https://github.com/Marcio-RF/openmic/releases/tag/untagged-1\n";
    }
    if (line.startsWith("release view"))
      return [
        "true",
        ...(this.drafts.get(tag) ?? []).map((f) => `"${f}"`),
      ].join(",");
    if (line.startsWith("release delete")) {
      this.drafts.delete(tag);
      return "";
    }
    throw new Error(`The fake gh has no "${line}"`);
  }
}

function lineOf({ command, args }: Call): string {
  return [
    basename(command).replace(/\.exe$/, ""),
    ...args.map((arg) => (isAbsolute(arg) ? basename(arg) : arg)),
  ].join(" ");
}

/** What the release reads in a program of Windows. */
export function exe(
  name: string,
  version: string,
  level = "asInvoker",
): Buffer {
  const text = (key: string, value: string) =>
    Buffer.from(`${key}\0\0${value}\0`, "utf16le");
  return Buffer.concat([
    Buffer.from(`MZ <requestedExecutionLevel level="${level}"/>`),
    // The code of the real app has the name of a field too.
    text("ProductVersion", "something else"),
    text("VS_VERSION_INFO", ""),
    text("ProductName", name),
    text("ProductVersion", version),
  ]);
}
