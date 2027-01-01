import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  bundleOf,
  checkSample,
  createSample,
  readSample,
  useAsUser,
} from "../scripts/released-sample.ts";
import { createCore } from "../src/index";
import { FakeClock, FakeHttp, FakeStorage, FakeSystem } from "./fakes";

// The command that makes the samples of `released/`. What the samples are for is
// in `released.test.ts`.

// Each test makes bundles, which took more than the usual 5 s beside Gradle and
// cargo.
vi.setConfig({ testTimeout: 30_000 });

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "openmic-released-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true });
});

/** The text of each file of the sample. */
function filesOf(version: string): Record<string, string> {
  const sample = join(folder, version);
  return Object.fromEntries(
    readdirSync(sample).map((name) => [
      name,
      readFileSync(join(sample, name), "utf8"),
    ]),
  );
}

test("a sample has the core, and what it left with a user who changed everything", async () => {
  await createSample(folder, "1.2.3");

  expect(Object.keys(filesOf("1.2.3")).sort()).toEqual([
    "core.quickjs.js",
    "dictionary-file.json",
    "documents.json",
  ]);
  const { core, documents, dictionaryFile } = readSample(folder, "1.2.3");
  expect(Object.keys(documents)).toEqual(["settings", "dictionary", "history"]);
  const clock = new FakeClock("2026-01-02T03:10:00.000Z");
  const user = core.createCore({
    http: new FakeHttp([], clock),
    storage: new FakeStorage(documents),
    clock,
    system: new FakeSystem("fr-FR"),
  });
  expect(await user.settings()).toEqual({
    sounds: false,
    languages: ["pt", "en"],
    history: true,
    windows: {
      showFab: true,
      startWithWindows: false,
      fabPosition: { x: 1804, y: 962 },
    },
    android: { fabHeight: 212, firstUseDone: true },
  });
  const terms = [
    {
      spelling: "Kaelith Conceição",
      heardForms: ["caelite conceição"],
      origin: "manual",
    },
    { spelling: "Zorvanne", heardForms: ["zorvane"], origin: "learned" },
  ];
  expect(await user.dictionary()).toMatchObject(terms);
  expect(dictionaryFile).toEqual({
    format: "openmic-dictionary",
    version: 1,
    terms,
  });
  expect(await user.history()).toMatchObject([
    {
      text: "Kaelith Conceição will call at nine",
      rawText: "Kaelith Conceição will call at nine",
      language: "en",
      cleaned: false,
    },
    {
      text: "A Zorvane confirmou a visita de terça.",
      rawText: "é a Zorvane confirmou a visita de terça",
      language: "pt",
      cleaned: true,
    },
  ]);
});

test("a document that nobody put in the sample, nor left out of it, makes none", async () => {
  const withAnother: typeof createCore = (ports) => {
    void ports.storage.write("notes", {});
    return createCore(ports);
  };

  await expect(useAsUser({ createCore: withAnother })).rejects.toThrow("notes");
});

test("a version that already has a sample is never written over", async () => {
  mkdirSync(join(folder, "1.2.3"));
  writeFileSync(join(folder, "1.2.3", "documents.json"), "frozen");

  await expect(createSample(folder, "1.2.3")).rejects.toThrow(
    "1.2.3 already has a sample",
  );

  expect(filesOf("1.2.3")).toEqual({ "documents.json": "frozen" });
});

test.each(["v1.2.3", "1.2", "../1.2.3", "01.2.3", ""])(
  "%j is not a version, and makes no sample",
  async (version) => {
    await expect(createSample(folder, version)).rejects.toThrow(
      "is not a version",
    );
    await expect(checkSample(folder, version)).rejects.toThrow(
      "is not a version",
    );
    expect(readdirSync(folder)).toEqual([]);
  },
);

test("the sample that the code makes now passes, and the check changes nothing", async () => {
  await createSample(folder, "1.2.3");
  const before = filesOf("1.2.3");

  await expect(checkSample(folder, "1.2.3")).resolves.toBeUndefined();

  expect(filesOf("1.2.3")).toEqual(before);
});

test("the check fails without a sample, and does not make one", async () => {
  await expect(checkSample(folder, "1.2.3")).rejects.toThrow(
    "1.2.3 has no sample",
  );
  expect(readdirSync(folder)).toEqual([]);
});

test.each(["core.quickjs.js", "documents.json", "dictionary-file.json"])(
  "the check fails with another %s, or without it",
  async (name) => {
    await createSample(folder, "1.2.3");
    const file = join(folder, "1.2.3", name);

    writeFileSync(file, `${readFileSync(file, "utf8")} `);
    await expect(checkSample(folder, "1.2.3")).rejects.toThrow(name);

    rmSync(file);
    await expect(checkSample(folder, "1.2.3")).rejects.toThrow(name);
  },
);

test("the bundle is the same from another folder, and from sources with CRLF", () => {
  const core = fileURLToPath(new URL("../", import.meta.url));
  const copy = join(folder, "packages", "core");
  cpSync(join(core, "src"), join(copy, "src"), { recursive: true });
  cpSync(
    join(core, "../../tsconfig.base.json"),
    join(folder, "tsconfig.base.json"),
  );
  for (const name of readdirSync(join(copy, "src"))) {
    const file = join(copy, "src", name);
    const text = readFileSync(file, "utf8").replace(/\r?\n/g, "\r\n");
    writeFileSync(file, text);
  }

  const bundle = bundleOf();

  expect(bundle).toContain("OpenMicCore");
  expect(bundle).not.toContain("\r");
  expect(bundleOf(copy) === bundle).toBe(true);
});
