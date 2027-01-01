import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  readSample,
  RELEASED,
  releasedVersions,
  useAsUser,
} from "../scripts/released-sample.ts";
import { createCore, type Core, type JsonValue } from "../src/index";
import {
  FakeClock,
  FakeHttp,
  FakeStorage,
  FakeSystem,
  throughJson,
} from "./fakes";

// What is already on the devices of the users, against the code and the files of
// now. Each folder of `released/` has what one version left there, and its core.
// When a test fails, the code of now is what changes, and never the sample: the
// README says how, in "The released formats".

const versions = releasedVersions(RELEASED);

const modelsFile: unknown = JSON.parse(
  readFileSync(new URL("../../../models.v1.json", import.meta.url), "utf8"),
);

/** Each call gives other ports, as when the app starts again. */
function start(
  create: typeof createCore,
  storage = new FakeStorage({}),
  now = 0,
): Core {
  const clock = new FakeClock(new Date(now).toISOString());
  const http = new FakeHttp([], clock);
  const system = new FakeSystem("pt-BR");
  return create({ http, storage, clock, system });
}

/** What the user sees. What comes from another context has other prototypes. */
async function allOf(core: Core) {
  return throughJson({
    settings: await core.settings(),
    dictionary: await core.dictionary(),
    history: await core.history(),
  });
}

// Without this, no version would be no test, and no failure.
test("there is a released version to test against", () => {
  expect(versions).not.toEqual([]);
});

describe.each(versions)("what %s left with the users", (version) => {
  const released = readSample(RELEASED, version);
  const documents = released.documents as Record<string, JsonValue>;
  const history = documents.history as { data: { items: { at: number }[] } };
  /** Of the last Ditado: a week later, the Histórico would be empty. */
  const now = Math.max(...history.data.items.map(({ at }) => at));
  /** The core of that version says what its documents have. */
  const hadBefore = () =>
    allOf(start(released.core.createCore, new FakeStorage(documents), now));

  // `toMatchObject` lets a new field in.
  test("the code of now reads its documents, with nothing lost or changed", async () => {
    const core = start(createCore, new FakeStorage(documents), now);

    // As a text, so that the failure also has what is wrong with the document.
    const readNow = await allOf(core).catch(String);

    expect(
      readNow,
      `The documents of ${version} need a migration`,
    ).toMatchObject(await hadBefore());
  });

  test("a change to its documents loses nothing else", async () => {
    const before = await hadBefore();
    const storage = new FakeStorage(documents);
    const sounds = !before.settings.sounds;
    const term = { spelling: "Vortanel", heardForms: ["vortanéu"] };

    const core = start(createCore, storage, now);
    await core.changeSettings({ sounds });
    await core.addTerm(term);

    await expect(
      allOf(start(createCore, storage, now)),
      `A change loses what ${version} stored`,
    ).resolves.toMatchObject({
      settings: { ...before.settings, sounds },
      dictionary: [...before.dictionary, term],
      history: before.history,
    });
  });

  test("the code of now imports its file of the Dicionário, and refuses nothing", async () => {
    const file = released.dictionaryFile;

    expect(
      await start(createCore).importDictionary(file),
      `The code of now has to read the version of the file that ${version} exports`,
    ).toMatchObject({ type: "imported", refused: [], terms: file.terms });
  });

  test("it accepts the models.v1.json of the repository", () => {
    let refusal: string | null = null;
    try {
      released.core.parseModels(modelsFile);
    } catch (error) {
      // Not an `Error` of this context.
      refusal = String(error);
    }

    expect(
      refusal,
      `${version} is installed and refuses this models.v1.json: the change needs a models.v2.json (ADR 0004)`,
    ).toBeNull();
  });

  test("it has an answer for a Dicionário that is exported now", async () => {
    const { dictionaryFile } = await useAsUser({ createCore });

    const { type } = await start(released.core.createCore).importDictionary(
      dictionaryFile,
    );

    expect(
      ["imported", "newer-version"],
      `${version} takes this file for a broken one: the change needs another version of the file`,
    ).toContain(type);
  });
});
