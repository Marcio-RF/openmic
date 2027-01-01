import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
import { quickjsBundle } from "../bundles.ts";
import type * as source from "../src/index";
import type {
  Correction,
  DictionaryFile,
  JsonValue,
  Settings,
  Term,
  TermInput,
} from "../src/index";
import {
  FakeClock,
  FakeHttp,
  FakeStorage,
  FakeSystem,
  type ScheduledHttpResult,
} from "../test/fakes.ts";

/**
 * What each released version left with the users: a folder for each one, which
 * nobody edits. `test/released.test.ts` runs the code of now against all of them.
 */
export const RELEASED = fileURLToPath(new URL("../released/", import.meta.url));

/** The documents that must not be lost. See `DISPENSABLE` for the others. */
const DOCUMENTS = ["settings", "dictionary", "history"] as const;

/** Those that the core makes again by itself, so no sample has them. */
const DISPENSABLE = ["models-file", "model-status", "cleanup-notice"];

/** What a user has after using a core. */
export interface UserData {
  documents: Record<(typeof DOCUMENTS)[number], JsonValue>;
  dictionaryFile: DictionaryFile;
}

/** A sample, with the core of that version ready to run. */
export interface Sample extends UserData {
  core: typeof source;
}

/** The versions with a sample. Git keeps no empty folder, so none may be no folder. */
export function releasedVersions(directory: string): string[] {
  return existsSync(directory) ? readdirSync(directory).sort() : [];
}

export function readSample(directory: string, version: string): Sample {
  const read = (name: string) =>
    readFileSync(join(directory, version, name), "utf8");
  return {
    core: loadBundle(read("core.quickjs.js")),
    documents: JSON.parse(read("documents.json")) as UserData["documents"],
    dictionaryFile: JSON.parse(read("dictionary-file.json")) as DictionaryFile,
  };
}

/** Makes the sample of a version from the code of now, and never twice. */
export async function createSample(
  directory: string,
  version: string,
): Promise<void> {
  const folder = folderOf(directory, version);
  if (existsSync(folder)) {
    throw new Error(`${version} already has a sample, which never changes.`);
  }
  // All of them before the first write, so that a failure leaves no folder.
  const files = await filesOfNow();
  mkdirSync(folder, { recursive: true });
  for (const [name, text] of files) writeFileSync(join(folder, name), text);
}

/** Rejects if the sample is missing or is not the one of the code of now. */
export async function checkSample(
  directory: string,
  version: string,
): Promise<void> {
  const folder = folderOf(directory, version);
  if (!existsSync(folder)) throw new Error(`${version} has no sample.`);
  const different = [...(await filesOfNow())]
    .filter(([name, text]) => {
      const file = join(folder, name);
      return !existsSync(file) || readFileSync(file, "utf8") !== text;
    })
    .map(([name]) => name);
  if (different.length > 0) {
    throw new Error(
      `The sample of ${version} is not what this code makes: ${different.join(", ")}.`,
    );
  }
}

function folderOf(directory: string, version: string): string {
  const number = "(0|[1-9]\\d*)";
  if (!new RegExp(`^${number}\\.${number}\\.${number}$`).test(version)) {
    throw new Error(`"${version}" is not a version, such as 0.1.0.`);
  }
  return join(directory, version);
}

/**
 * The text of each file of a sample.
 *
 * The check compares the bundle too. esbuild writes the paths of the sources
 * relative to the package and with `/`, and the line breaks as LF, so neither the
 * folder of the checkout nor its line endings change the bundle: a test says so.
 * Git gives these files with LF on every system (`.gitattributes`). Another
 * version of esbuild may write another bundle, and the lockfile fixes which one.
 * The bundle keeps some comments of the sources, so one that changes counts too.
 */
async function filesOfNow(): Promise<Map<string, string>> {
  const bundle = bundleOf();
  // The core of the bundle, and not of the sources: it is what the users run.
  const { documents, dictionaryFile } = await useAsUser(loadBundle(bundle));
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  return new Map([
    ["core.quickjs.js", bundle],
    ["documents.json", json(documents)],
    ["dictionary-file.json", json(dictionaryFile)],
  ]);
}

/** The bundle that goes in the apps. The folder is that of the package. */
export function bundleOf(folder = quickjsBundle.absWorkingDir): string {
  const { outputFiles } = buildSync({
    ...quickjsBundle,
    absWorkingDir: folder,
    write: false,
  });
  return outputFiles.map((file) => file.text).join("\n");
}

/** Runs it where only the globals of the language exist, as in QuickJS. */
function loadBundle(script: string): typeof source {
  return runInNewContext(`${script}\nOpenMicCore`) as typeof source;
}

// What the user does has to leave something in every field, and not its initial
// value: nobody would see that one being lost. A new setting that is required, or a
// new origin of a Termo, does not compile until it is here, and a document that
// is neither in `DOCUMENTS` nor in `DISPENSABLE` fails. Nothing asks for an optional
// setting: add it by hand.

const SETTINGS = {
  sounds: false,
  languages: ["pt", "en"],
  // Its initial value, because off there would be no Histórico.
  history: true,
  windows: {
    showFab: true,
    startWithWindows: false,
    fabPosition: { x: 1804, y: 962 },
  },
  android: { fabHeight: 212, firstUseDone: true },
} satisfies Settings;

const TERMS = {
  manual: {
    spelling: "Kaelith Conceição",
    heardForms: ["caelite conceição"],
  },
  learned: { spelling: "Zorvanne", heardForms: ["zorvane"] },
} satisfies Record<Term["origin"], TermInput>;

const CLEANED = "A Zorvane confirmou a visita de terça.";

/** The user corrects the word in the field. */
const CORRECTION: Correction = {
  insertedText: CLEANED,
  fieldTextBefore: CLEANED,
  fieldText: CLEANED.replace("Zorvane", TERMS.learned.spelling),
};

const ANSWERS: ScheduledHttpResult[] = [
  // The first Ditado, with the Limpeza.
  answer({
    text: " é a Zorvane confirmou a visita de terça",
    language: "Portuguese",
  }),
  answer({
    choices: [{ message: { content: CLEANED }, finish_reason: "stop" }],
  }),
  // The models file of the repository, which each Ditado may ask for once a day.
  { type: "response", status: 503, headers: {}, body: "" },
  // The second one, without it.
  answer({
    text: " caelite conceição will call at nine",
    language: "English",
  }),
  { type: "timeout" },
];

function answer(body: JsonValue): ScheduledHttpResult {
  return { type: "response", status: 200, headers: {}, tookMs: 700, body };
}

/** What a user who uses all that is stored has. It is always the same. */
export async function useAsUser({
  createCore,
}: Pick<typeof source, "createCore">): Promise<UserData> {
  const clock = new FakeClock("2026-01-02T03:04:05.000Z");
  const http = new FakeHttp(ANSWERS, clock);
  const storage = new FakeStorage({});
  const system = new FakeSystem("pt-BR");
  const core = createCore({ http, storage, clock, system });
  const dictate = async (audioRef: string) => {
    clock.advance(60_000);
    await core.processDictation({ audioRef, durationMs: 4200 });
    // What a Ditado stores after its result. Nothing here waits for a timer.
    await new Promise((resolve) => setTimeout(resolve));
  };

  await core.changeSettings(SETTINGS);
  await core.addTerm(TERMS.manual);
  await dictate("recording-1");
  await core.observeCorrection(CORRECTION);
  // A Termo is learned without Formas ouvidas, which only the user gives.
  const { spelling } = TERMS.learned;
  await core.editTerm({ spelling, term: TERMS.learned });
  await dictate("recording-2");

  if (http.unused > 0 || http.unexpected.length > 0) {
    throw new Error("The Ditados did not ask for the answers of the sample.");
  }
  const known: string[] = [...DOCUMENTS, ...DISPENSABLE];
  const unknown = Object.keys(storage.written).filter(
    (name) => !known.includes(name),
  );
  if (unknown.length > 0) {
    throw new Error(
      `Put these in DOCUMENTS, or in DISPENSABLE if the user loses nothing without them: ${unknown.join(", ")}.`,
    );
  }
  const documents = Object.fromEntries(
    DOCUMENTS.map((name) => {
      const document = storage.written[name];
      if (document === undefined) throw new Error(`There is no "${name}".`);
      return [name, document];
    }),
  ) as UserData["documents"];
  return { documents, dictionaryFile: await core.exportDictionary() };
}
