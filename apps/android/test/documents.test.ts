import { createCore, type JsonValue } from "@openmic/core";
import { expect, test } from "vitest";
import { inventedDocuments, notShown } from "../scripts/documents.ts";

const NOW = Date.parse("2027-01-02T03:04:05.000Z");
const documents = inventedDocuments(NOW);

test("the core reads the invented documents, and deletes nothing of them", async () => {
  const written: string[] = [];
  const stored = new Map<string, JsonValue>(Object.entries(documents));
  const core = createCore({
    http: { send: () => Promise.reject(new Error("No request is expected")) },
    storage: {
      read: (name) => Promise.resolve(stored.get(name) ?? null),
      write: (name) => {
        written.push(name);
        return Promise.resolve();
      },
    },
    clock: { now: () => NOW },
    system: { language: () => Promise.resolve("en-US") },
  });

  const settings = await core.settings();
  expect(settings.languages).toHaveLength(2);
  expect(settings.history).toBe(true);
  expect(settings.android.firstUseDone).toBe(true);
  const items = await core.history();
  expect(items.map(({ cleaned }) => cleaned)).toEqual([true, false]);
  const terms = await core.dictionary();
  expect(terms.map(({ origin }) => origin)).toEqual(["manual", "learned"]);
  expect(written).toEqual([]);
});

const shown = [
  "Olá",
  "The garden needs water.",
  "Kaelith Conceição",
  "Vortana",
];

test.each(["Portuguese, English", "Português, Inglês"])(
  "a page with all the documents, and the languages as %s",
  (languages) => {
    expect(notShown([languages, "x", ...shown], documents)).toEqual([]);
  },
);

test.each(shown)("a page without %s", (text) => {
  const page = ["Portuguese, English", ...shown].filter((one) => one !== text);
  expect(notShown(page, documents)).toEqual([text]);
});

test("a page with only one of the languages", () => {
  expect(notShown(["English", "Portuguese", ...shown], documents)).toEqual([
    "Portuguese, English",
    "Português, Inglês",
  ]);
});
