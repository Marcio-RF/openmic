import { describe, expect, test, vi } from "vitest";
import {
  createCore,
  DictationCancelled,
  type JsonValue,
  type StoragePort,
  type Term,
} from "../src/index";
import { FakeClock, FakeHttp, FakeStorage, FakeSystem } from "./fakes";

const recording = { audioRef: "recording-7", durationMs: 4200 };
const NOW = "2026-01-02T03:04:05.000Z";

const term = (spelling: string, ...heardForms: string[]): Term => ({
  spelling,
  heardForms,
  origin: "manual",
  lastUsedAt: 0,
});
const stored = (...terms: Term[]) => ({
  dictionary: { version: 1, data: { terms } },
});
const termsIn = (storage: FakeStorage) =>
  (storage.written.dictionary as { data: { terms: Term[] } } | undefined)?.data
    .terms;

/** A Ditado in which Groq hears the text, and the Limpeza fails. */
function dictating(heard: string, storage: StoragePort) {
  const clock = new FakeClock(NOW);
  const answer = (status: number, body: JsonValue) =>
    ({ type: "response", status, headers: {}, body }) as const;
  const http = new FakeHttp(
    [
      answer(200, { text: heard }),
      answer(500, ""),
      answer(500, ""),
      { type: "network-error" },
    ],
    clock,
  );
  const system = new FakeSystem("pt-BR");
  return { http, core: createCore({ http, storage, clock, system }) };
}

async function rawText(heard: string, ...terms: Term[]): Promise<unknown> {
  const { core } = dictating(heard, new FakeStorage(stored(...terms)));
  const result = await core.processDictation(recording);
  return result.type === "text" ? result.rawText : result;
}

const kaelith = term("Kaelith", "caelite");

describe("the Formas ouvidas", () => {
  test.each([
    ["any case", "Caelite e CAELITE", "Kaelith e Kaelith"],
    ["punctuation around", "(caelite), “caelite”.", "(Kaelith), “Kaelith”."],
    ["a dash", "caelite—caelite - caelite", "Kaelith—Kaelith - Kaelith"],
    ["the possessive", "caelite's e caelite’s", "Kaelith's e Kaelith’s"],
    ["after an elision", "d'caelite l’caelite", "d'Kaelith l’Kaelith"],
    ["inside a word", "caelites recaelite", null],
    ["next to an accent", "caeliteé écaelite", null],
    ["an accent apart", "caelite\u0301", null],
    ["next to a digit or _", "caelite2 2caelite caelite_a", null],
    ["part of a compound", "caelite-mor anti-caelite", null],
    ["before an apostrophe", "caelite't", null],
    ["another script without spaces", "caeliteを使う", "Kaelithを使う"],
  ])("a whole word: %s", async (_, heard, expected) => {
    expect(await rawText(heard, kaelith)).toBe(expected ?? heard);
  });

  test.each([
    [
      "with accents",
      term("Uísquer", "é o uísqui"),
      "é o uísqui é",
      "Uísquer é",
    ],
    ["with signs", term("C++", "c++ (cê)"), "o c++ (cê).", "o C++."],
    [
      "of several words",
      term("OpenMic", "open mike"),
      "o open  mike",
      "o OpenMic",
    ],
    ["with a curly apostrophe", term("Dário", "d’ário"), "o d'ário", "o Dário"],
    [
      "that ends in a number",
      term("GPT 4", "gepetê 4"),
      "gepetê 4.5",
      "gepetê 4.5",
    ],
    [
      "in Chinese or Japanese",
      term("鈴木", "鈴気"),
      "私は鈴気です",
      "私は鈴木です",
    ],
    ["in Japanese next to digits", term("鈴木", "鈴気"), "2鈴気2", "2鈴木2"],
    [
      "with a $ in the spelling",
      term("$& Cia", "caelite"),
      "a caelite",
      "a $& Cia",
    ],
    [
      "the spelling in another case",
      term("OpenMic", "openmic"),
      "Openmic",
      "OpenMic",
    ],
  ])("one %s", async (_, each, heard, expected) => {
    expect(await rawText(heard, each)).toBe(expected);
  });

  test("what was replaced is not replaced again", async () => {
    // The core refuses the first one, but an older version may have stored it.
    const chain = [term("beta", "alfa"), term("gama", "beta")];
    expect(await rawText("alfa beta", ...chain)).toBe("beta gama");
  });

  test("the longest one wins", async () => {
    const terms = [term("OpenMic", "ópen"), term("OpenMic Pro", "ópen pró")];
    expect(await rawText("ópen pró e ópen", ...terms)).toBe(
      "OpenMic Pro e OpenMic",
    );
  });

  test("a spelling that is already right is left alone, even with a Forma ouvida inside", async () => {
    const terms = [term("OpenMic", "open mic"), term("Open Mic Night")];
    expect(await rawText("a Open Mic Night do open mic", ...terms)).toBe(
      "a Open Mic Night do OpenMic",
    );
  });
});

describe("the last use", () => {
  const lastUses = async (heard: string, ...terms: Term[]) => {
    const storage = new FakeStorage(stored(...terms));
    await dictating(heard, storage).core.processDictation(recording);
    await new Promise((resolve) => setTimeout(resolve));
    return (termsIn(storage) ?? [])
      .filter(({ lastUsedAt }) => lastUsedAt === Date.parse(NOW))
      .map(({ spelling }) => spelling);
  };

  test("is of the Termos that are whole words of the text, in any case", async () => {
    const terms = [term("Backlog"), term("Mic"), term("São Tomé"), term("Log")];
    expect(await lastUses("backlog de são tomé no OpenMic", ...terms)).toEqual([
      "Backlog",
      "São Tomé",
    ]);
  });

  test("the text does not wait for it to be stored", async () => {
    const storage = new FakeStorage(stored(kaelith));
    const write = vi.fn(() => new Promise<void>(() => undefined));
    storage.write = write;
    const { core } = dictating("a caelite", storage);
    await expect(core.processDictation(recording)).resolves.toMatchObject({
      text: "a Kaelith",
    });
    await vi.waitFor(() => {
      expect(write).toHaveBeenCalledWith("dictionary", expect.anything());
    });
  });

  test("a storage that fails does not fail the Ditado", async () => {
    const storage = new FakeStorage(stored(kaelith));
    storage.write = () => Promise.reject(new Error("disk full"));
    const { core } = dictating("a caelite", storage);
    await expect(core.processDictation(recording)).resolves.toMatchObject({
      text: "a Kaelith",
    });
  });

  test("changes made during the Ditado are kept", async () => {
    const storage = new FakeStorage(stored(kaelith, term("Vortana")));
    const { core, http } = dictating("a caelite e a Vortana", storage);
    const send = http.send.bind(http);
    let changes: Promise<unknown> | undefined;
    http.send = (request) => {
      changes ??= Promise.all([
        core.addTerm({ spelling: "Renata", heardForms: [] }),
        core.removeTerm("Vortana"),
      ]);
      return send(request);
    };
    await core.processDictation(recording);
    await changes;
    await vi.waitFor(() => {
      expect(termsIn(storage)).toEqual([
        { ...kaelith, lastUsedAt: Date.parse(NOW) },
        { ...term("Renata"), lastUsedAt: Date.parse(NOW) },
      ]);
    });
  });

  test.each([1, 2, 3])(
    "a Ditado cancelled during request %i changes nothing",
    async (request) => {
      const storage = new FakeStorage(stored(kaelith));
      const { core, http } = dictating("a caelite", storage);
      const cancellation = { cancelled: false };
      const send = http.send.bind(http);
      http.send = (sent) => {
        const answer = send(sent);
        cancellation.cancelled = http.requests.length >= request;
        return answer;
      };
      await expect(
        core.processDictation(recording, cancellation),
      ).rejects.toBeInstanceOf(DictationCancelled);
      await new Promise((resolve) => setTimeout(resolve));
      expect(termsIn(storage)).toBeUndefined();
    },
  );
});

test("a Ditado cancelled after the Limpeza, while the core looks at the settings, changes nothing", async () => {
  const storage = new FakeStorage(stored(kaelith));
  const { core, http } = dictating("a caelite", storage);
  const cancellation = { cancelled: false };
  const read = storage.read.bind(storage);
  storage.read = (name) => {
    // The transcription and both models of the Limpeza have answered.
    cancellation.cancelled ||=
      name === "settings" && http.requests.length === 3;
    return read(name);
  };
  await expect(
    core.processDictation(recording, cancellation),
  ).rejects.toBeInstanceOf(DictationCancelled);
  await new Promise((resolve) => setTimeout(resolve));
  expect(Object.keys(storage.written)).not.toContain("dictionary");
  expect(Object.keys(storage.written)).not.toContain("history");
});

test("of two Termos used at the same time, the last to come in goes first", async () => {
  const storage = new FakeStorage(stored(kaelith, term("Vortana")));
  const { core, http } = dictating("oi", storage);
  await core.processDictation(recording);
  expect(http.requests[0]?.body).toMatchObject({
    parts: expect.arrayContaining([
      { name: "prompt", value: "Vortana, Kaelith" },
    ]) as unknown,
  });
});

test("two Termos added at the same time are both kept", async () => {
  const storage = new FakeStorage({});
  const { core } = dictating("", storage);
  await Promise.all([
    core.addTerm({ spelling: "Kaelith", heardForms: [] }),
    core.addTerm({ spelling: "Vortana", heardForms: [] }),
  ]);
  expect((await core.dictionary()).map(({ spelling }) => spelling)).toEqual([
    "Kaelith",
    "Vortana",
  ]);
});
