import data from "./common-words.json" with { type: "json" };
import { wordKey } from "./whole-words";
import { basesOf, WITH_PRONOUN } from "./word-forms";

/** One text and not a set, which would take much more memory, for good. */
const WORDS = ` ${data.words} `;

/**
 * Whether it is a frequent word of Portuguese or English, in any case, or not a
 * word at all, such as a number. An expression of more than one word is not.
 */
export function isCommonWord(text: string): boolean {
  return isCommon(text, (word) => WORDS.includes(` ${word} `));
}

/** An `isCommonWord` for many texts: slower to make, and much faster for each. */
export function commonWordTester(): (text: string) => boolean {
  const words = new Set(data.words.split(" "));
  return (text) => isCommon(text, (word) => words.has(word));
}

function isCommon(text: string, isInList: (word: string) => boolean): boolean {
  const word = wordKey(text).replace(
    // Without the look behind, a long row of signs would take very long.
    /^[.,;:!?…"“”()']+|(?<![.,;:!?…"“”()'])[.,;:!?…"“”()']+$/g,
    "",
  );
  if (!/\p{L}/u.test(word)) return true;
  if (word.includes(" ")) return false;
  return WITH_PRONOUN.test(word) || [word, ...basesOf(word)].some(isInList);
}
