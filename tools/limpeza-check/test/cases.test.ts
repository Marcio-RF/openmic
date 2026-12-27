import { expect, test } from "vitest";
import { CATEGORIES, loadCases, parseCases } from "../src/cases.ts";

const textCase = {
  id: "um-caso",
  category: "hesitation",
  language: "pt",
  critical: false,
  watch: "The hesitations go.",
  text: "é tipo isso",
};

test("the repository has about 30 cases, most of them from text", async () => {
  const cases = await loadCases();
  const audio = cases.filter(({ source }) => source.type === "audio");

  expect(cases.length).toBeGreaterThanOrEqual(28);
  expect(cases.length - audio.length).toBeGreaterThan(audio.length);
  expect(audio.map(({ id }) => id)).toEqual([
    "hesitacao",
    "autocorrecao",
    "pergunta",
    "pedido",
    "informal",
    "termos-ingles",
    "numeros-datas",
    "curto",
    "dicionario",
    "ingles",
    "longo",
  ]);
});

test("the cases of the repository cover every category", async () => {
  const covered = new Set((await loadCases()).map(({ category }) => category));
  expect([...covered].sort()).toEqual([...CATEGORIES].sort());
});

test("every question, request and number of the repository is critical", async () => {
  const lenient = (await loadCases()).filter(
    ({ category, critical }) =>
      ["request", "numbers and dates"].includes(category) && !critical,
  );
  expect(lenient).toEqual([]);
});

test("a case has a text already transcribed or the script of an audio", () => {
  const { text, ...rest } = textCase;
  const cases = parseCases([
    textCase,
    { ...rest, id: "outro", script: "É, tipo, isso.", terms: ["Kaelith"] },
  ]);

  expect(cases).toMatchObject([
    { id: "um-caso", source: { type: "text", text }, terms: [] },
    {
      id: "outro",
      source: { type: "audio", script: "É, tipo, isso." },
      terms: ["Kaelith"],
    },
  ]);
});

test.each([
  ["both a text and a script", { script: "a" }, "text or script"],
  ["neither", { text: undefined }, "text or script"],
  ["an unknown category", { category: "poetry" }, "category"],
  ["no critical", { critical: undefined }, "critical"],
  ["an empty watch", { watch: " " }, "watch"],
  ["an id that is not a file name", { id: "../x" }, "id"],
  ["a misspelled field", { termos: ["a"] }, "termos"],
  ["terms that are not texts", { terms: [1] }, "terms"],
])("refuses a case with %s, and says where", (_, change, where) => {
  const parse = () => parseCases([{ ...textCase, ...change }]);
  expect(parse).toThrow(where);
});

test("refuses two cases with the same id", () => {
  expect(() => parseCases([textCase, textCase])).toThrow("um-caso");
});
