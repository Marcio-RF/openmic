import { describe, expect, test } from "vitest";
import { correctedSpellings } from "../src/correction";

const learned = (insertedText: string, fieldText: string) =>
  correctedSpellings({ insertedText, fieldText });

const PHRASE = "Fala com a Caelite amanhã.";

describe("a corrected word", () => {
  test.each([
    ["the only one", "Caelite", "Kaelith", "Kaelith"],
    [
      "the only one, with more text after it",
      "Caelite",
      "Kaelith, oi!",
      "Kaelith",
    ],
    ["the first", "Caelite, bom dia", "Kaelith, bom dia", "Kaelith"],
    ["the last", "Fala com a Caelite", "Fala com a Kaelith", "Kaelith"],
    [
      "the last, with text after it",
      "Fala com a Caelite",
      "Fala com a Kaelith já",
      "Kaelith",
    ],
    [
      "another word",
      "Fala com a Caelite hoje",
      "Fala com a Zoraide hoje",
      "Zoraide",
    ],
    [
      "another word at the end",
      "Fala com a Caelite",
      "Fala com a Zoraide",
      "Zoraide",
    ],
    [
      "another word at the start",
      "Caelite, bom dia",
      "Zoraide, bom dia",
      "Zoraide",
    ],
    ["only the case", "usa o kaelith aqui", "usa o Kaelith aqui", "Kaelith"],
    [
      "only an accent",
      "fala com a Zoraíde aqui",
      "fala com a Zoraide aqui",
      "Zoraide",
    ],
    [
      "with an article before it",
      "Fala com Caelite hoje",
      "Fala com a Kaelith hoje",
      "Kaelith",
    ],
    [
      "with a surname after it",
      "Fala com Caelite hoje",
      "Fala com Kaelith Zoraide hoje",
      "Kaelith",
    ],
    [
      "two words into one",
      "usa o open mike hoje",
      "usa o OpenMic hoje",
      "OpenMic",
    ],
    [
      "quotes around",
      "Fala com a Caelite hoje",
      "Fala com a “Kaelith”, hoje",
      "Kaelith",
    ],
    ["a possessive", "I saw Caelite's car", "I saw Kaelith’s car", "Kaelith"],
    [
      "a hyphen",
      "chama o Caelite-Mor hoje",
      "chama o Kaelith-Mor hoje",
      "Kaelith-Mor",
    ],
    [
      "an apostrophe",
      "chama a Dozória hoje",
      "chama a D’Ozória hoje",
      "D’Ozória",
    ],
    [
      "a point inside",
      "usa o vortidjs hoje",
      "usa o Vortid.js. Hoje",
      "Vortid.js",
    ],
    [
      "in a language without spaces",
      "私はCaeliteを使う",
      "私はKaelithを使う",
      "Kaelith",
    ],
    [
      "the same text there, already right",
      `${PHRASE} Oi`,
      "Fala com a Kaelith amanhã. Oi Fala com a Kaelith amanhã. Oi",
      "Kaelith",
    ],
  ])("%s", (_, inserted, field, expected) => {
    expect(learned(inserted, field)).toEqual([expected]);
  });

  test("of a long text, in a long field", () => {
    const words = "o contrato novo chegou ontem de tarde e ninguém leu".split(
      " ",
    );
    const others = (count: number) =>
      Array.from({ length: count }, (_, at) => words[(at * at) % 10]).join(" ");
    const text = (name: string) => `${others(200)} ${name} ${others(200)}`;
    const field = `${others(1000)} fim\n${text("Kaelith")}\n${others(1000)}`;
    expect(learned(text("Caelite"), field)).toEqual(["Kaelith"]);
  });
});

describe("nothing is learned from", () => {
  test.each([
    ["the text as it went in", PHRASE, `Oi. ${PHRASE} Tchau`],
    ["punctuation", PHRASE, "Fala com a (Caelite), amanhã!"],
    ["another kind of apostrophe", "a D'Ozória veio", "a D’Ozória veio"],
    [
      "a possessive that was added",
      "Caelite car is new",
      "Caelite's car is new",
    ],
    ["an empty field", PHRASE, ""],
    ["an empty text", "", "Kaelith"],
    ["a word before the text", "Caelite, bom dia", "Zoraide Caelite, bom dia"],
    [
      "the last word deleted before other text",
      "Fala com a Caelite",
      "Fala com a Zoraide já saiu",
    ],
    [
      "the first word deleted after other text",
      "Caelite, bom dia",
      "Oi Zoraide, bom dia",
    ],
    [
      "a text that was deleted, near a word like it",
      "Caelite",
      "Liga para Kaelith hoje",
    ],
    [
      "one word turned into two",
      "usa o vortadesk hoje",
      "usa o Vorta Desk hoje",
    ],
    [
      "a line that a terminal broke",
      "usa o Vortana hoje",
      "usa o Vorta\nna hoje",
    ],
    [
      "a word that is still there twice",
      "vi a Caelite",
      "vi a Caelite. vi a Kaelith",
    ],
    [
      "some words in the place of others",
      "Fala com a Caelite Vortana hoje",
      "Fala com a Zoraide Quirino hoje",
    ],
    [
      "an address",
      "escreve para caelite hoje",
      "escreve para kaelite@vortana.example hoje",
    ],
    ["a language without spaces", "私は鈴気です", "私は鈴木です"],
  ])("%s", (_, inserted, field) => {
    expect(learned(inserted, field)).toEqual([]);
  });

  test("a text and a field that would take too long to compare", () => {
    const text = "oi ".repeat(1500);
    expect(learned(`${text} Caelite`, `${text} Kaelith`)).toEqual([]);
  });

  test.each([
    "Ontem Zoraide mandou Quirino com Vortana para Kaelith",
    // Even with a word that is like one of the first.
    "Kaelith mandou tudo ontem",
  ])("a sentence that was written again: %s", (field) => {
    expect(learned("Preciso falar com a Caelite sobre isso", field)).toEqual(
      [],
    );
  });
});
