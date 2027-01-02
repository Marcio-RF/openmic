// What the files outside this package have to say. The version is in one place, the package.json of the root. A second one would
// have to be raised too, and someone would forget it.
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { undoCommands } from "../src/github.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => readFileSync(root + path, "utf8");

test("the root has a version, and no other package has one", () => {
  const version = (path: string) =>
    (JSON.parse(read(path)) as { version?: string }).version;
  const packages = globSync("{apps,packages,tools}/*/package.json", {
    cwd: root,
  });

  expect(version("package.json")).toMatch(/^\d+\.\d+\.\d+$/);
  expect(packages.length).toBeGreaterThan(5);
  expect(packages.filter((path) => version(path) !== undefined)).toEqual([]);
});

test("both apps take the version of the root", () => {
  const tauri = "apps/windows/src-tauri";
  const config = JSON.parse(read(`${tauri}/tauri.conf.json`)) as {
    version: string;
  };
  expect(config.version).toBe("../../../package.json");
  // Without this line, a build after a new version would have the old one.
  expect(read(`${tauri}/build.rs`)).toContain(
    "cargo:rerun-if-changed=../../../package.json",
  );
  const [crate = ""] = read(`${tauri}/Cargo.toml`).split(
    "[build-dependencies]",
  );
  expect(crate).not.toMatch(/^version/m);

  const gradle = read("apps/android/app/build.gradle.kts");
  expect(gradle).toContain('"../../package.json"');
  expect(gradle).toMatch(/versionName = projectVersion$/m);
});

// For a run that was killed, and could not say them.
test("the README has the commands that undo a draft", () => {
  const commands = Object.values(undoCommands("v0.1.0"));
  expect(read("README.md")).toContain(`\n${commands.join("\n")}\n`);
});
