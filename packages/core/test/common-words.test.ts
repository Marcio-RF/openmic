import { expect, test } from "vitest";
import { commonWordTester, isCommonWord } from "../src/common-words";

const words = (text: string) => text.split(" ");

test.each([
  ["Portuguese", words("você não é casa então reunião guarda-chuva")],
  [
    "Portuguese plurals",
    words("reuniões contratos planilhas prazos relatórios"),
  ],
  [
    "Portuguese verbs",
    words(
      "digitaríamos falei digitamos agendou enviaram revisando faríamos coubesse feito",
    ),
  ],
  ["verbs with a pronoun", words("mandou-me fazê-lo disse-lhe reuni-los")],
  ["English", words("the meeting children wrote better I Monday")],
  [
    "English forms",
    words("clouds meetings shipped coding rescheduled today's"),
  ],
  ["any case and apostrophe", words("CASA Não don't don’t")],
  ["punctuation around", ["casa,", "“cloud”", "é…"]],
  ["numbers and signs", ["10", "2,5", "-", "..."]],
])("%s: they are common", (_, common) => {
  expect(common.filter((word) => !isCommonWord(word))).toEqual([]);
  const isCommon = commonWordTester();
  expect(common.filter((word) => !isCommon(word))).toEqual([]);
});

test.each([
  ["names", words("Kaelith Vortana Renata Supabase Kubernetes Marcio")],
  ["misheard names", words("caelite vortena clode quiuí postgrê openmike")],
  ["expressions of common words", ["open mike", "a casa", "a aardvark"]],
  ["other scripts", ["Шевченко", "渋谷"]],
])("%s: they are not common", (_, uncommon) => {
  expect(uncommon.filter(isCommonWord)).toEqual([]);
  expect(uncommon.filter(commonWordTester())).toEqual([]);
});
