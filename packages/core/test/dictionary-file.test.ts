import { expect, test, vi } from "vitest";
import { createCore, type JsonValue, type Term } from "../src/index";
import { FakeClock, FakeHttp, FakeStorage, FakeSystem } from "./fakes";

const kaelith: Term = {
  spelling: "Kaelith",
  heardForms: ["caelite"],
  origin: "manual",
  lastUsedAt: 0,
};

function coreWith(...terms: Term[]) {
  const storage = new FakeStorage({
    dictionary: { version: 1, data: { terms } },
  });
  const clock = new FakeClock("2026-01-02T03:04:05.000Z");
  const http = new FakeHttp([], clock);
  const system = new FakeSystem("pt-BR");
  return { storage, core: createCore({ http, storage, clock, system }) };
}

const term = (spelling: string, ...heardForms: string[]) => ({
  spelling,
  heardForms,
  origin: "manual",
});
const file = (...terms: JsonValue[]) => ({
  format: "openmic-dictionary",
  version: 1,
  terms,
});

test.each<[string, JsonValue]>([
  ["nothing", null],
  ["a text", "openmic-dictionary"],
  ["a list", [file()]],
  ["an empty object", {}],
  ["the stored document", { version: 1, data: { terms: [kaelith] } }],
  ["another format", { ...file(term("Vortana")), format: "other" }],
  ["another format, newer", { ...file(), format: "other", version: 2 }],
  ["no version", { format: "openmic-dictionary", terms: [] }],
  ["version 0", { ...file(), version: 0 }],
  ["version 1.5", { ...file(), version: 1.5 }],
  ["a version in a text", { ...file(), version: "2" }],
  ["no Termos", { format: "openmic-dictionary", version: 1 }],
  ["Termos that are no list", { ...file(), terms: { 0: term("Vortana") } }],
  ["a Termo that is null", file(term("Vortana"), null)],
  ["a spelling that is no text", file({ ...term("Vortana"), spelling: 7 })],
  ["no Formas ouvidas", file({ spelling: "Vortana", origin: "manual" })],
  [
    "a Forma ouvida that is no text",
    file({ ...term("Vortana"), heardForms: ["vortena", null] }),
  ],
  ["another origin", file({ ...term("Vortana"), origin: "robot" })],
])("an invalid file changes nothing: %s", async (_, invalid) => {
  const { core, storage } = coreWith(kaelith);
  expect(await core.importDictionary(invalid)).toEqual({ type: "invalid" });
  expect(storage.written).toEqual({});
});

test("a file with more than anybody would write changes nothing", async () => {
  const { core, storage } = coreWith();
  // The spelling counts too.
  const forms = Array.from({ length: 4_999 }, () => "vortena");
  expect(
    await core.importDictionary(file(term("Vortana", ...forms, "vor tana"))),
  ).toEqual({ type: "too-large" });
  expect(storage.written).toEqual({});
  expect(
    await core.importDictionary(file(term("Vortana", ...forms))),
  ).toMatchObject({ type: "imported", added: 1 });
});

test("a text of more than 200 characters stays out, and comes back cut", async () => {
  const { core } = coreWith();
  const long = "v".repeat(200);
  const imported = await core.importDictionary(
    file(term(`${long}x`, "vortena"), term("Vortana", `${long}x`), term(long)),
  );
  expect(imported).toMatchObject({
    added: 2,
    refused: [
      { spelling: `${long}…`, refusal: { type: "too-long", heardForm: null } },
      {
        spelling: "Vortana",
        refusal: { type: "too-long", heardForm: `${long}…` },
      },
    ],
  });
  expect((await core.dictionary()).map(({ spelling }) => spelling)).toEqual([
    "Vortana",
    long,
  ]);
});

test("what one device exports, another imports in full", async () => {
  const from = coreWith(kaelith, {
    spelling: "OpenMic",
    heardForms: ["openmic", "open mike"],
    origin: "learned",
    lastUsedAt: 5,
  });
  const to = coreWith();
  const exported = await from.core.exportDictionary();
  const imported = await to.core.importDictionary(exported);
  expect(imported).toMatchObject({ added: 2, refused: [] });
  expect(await to.core.exportDictionary()).toEqual(exported);
});

test("the Formas ouvidas that are already there are not refused", async () => {
  // An older version may have taken one that is now a common word.
  const { core } = coreWith({ ...kaelith, heardForms: ["casa"] });
  const exported = await core.exportDictionary();
  expect(await core.importDictionary(exported)).toMatchObject({
    unchanged: 1,
    refused: [],
  });
});

test("an import is one write, and loses no change made at the same time", async () => {
  const { core, storage } = coreWith(kaelith);
  const write = vi.spyOn(storage, "write");
  await Promise.all([
    core.addTerm({ spelling: "OpenMic", heardForms: [] }),
    core.importDictionary(file(term("Vortana", "vortena"), term("Bentivar"))),
    core.removeTerm("Kaelith"),
  ]);
  expect(write).toHaveBeenCalledTimes(3);
  expect((await core.dictionary()).map(({ spelling }) => spelling)).toEqual([
    "OpenMic",
    "Vortana",
    "Bentivar",
  ]);
});

test("an import that could not be stored rejects", async () => {
  const { core, storage } = coreWith(kaelith);
  storage.write = () => Promise.reject(new Error("disk full"));
  await expect(core.importDictionary(file(term("Vortana")))).rejects.toThrow();
  expect(await core.dictionary()).toEqual([kaelith]);
});
