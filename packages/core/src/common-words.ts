import data from "./common-words.json" with { type: "json" };
import { wordKey } from "./whole-words";
import { basesOf, WITH_PRONOUN } from "./word-forms";

/** One text and not a set, which would take memory and time to make. */
const WORDS = ` ${data.words} `;

/**
 * Whether it is a frequent word of Portuguese or English, in any case, or not a
 * word at all, such as a number. An expression of more than one word is not.
 */
export function isCommonWord(text: string): boolean {
  const word = wordKey(text).replace(
    /^[.,;:!?…"“”()']+|[.,;:!?…"“”()']+$/g,
    "",
  );
  if (!/\p{L}/u.test(word)) return true;
  if (word.includes(" ")) return false;
  return (
    WITH_PRONOUN.test(word) ||
    [word, ...basesOf(word)].some((each) => WORDS.includes(` ${each} `))
  );
}
