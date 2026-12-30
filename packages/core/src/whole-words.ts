/**
 * What tells two words apart here: neither the case, nor the kind of apostrophe,
 * nor how much space there is between the words of an expression.
 */
export function wordKey(text: string): string {
  return text
    .normalize("NFC")
    .replace(/’/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * The scripts that write one word after the other without a space, for the
 * inside of a `[]` of a pattern.
 */
export const WITHOUT_SPACES = "Han Hiragana Katakana Thai Lao Khmer Myanmar"
  .split(" ")
  .map((script) => `\\p{Script=${script}}`)
  .join("");

/** A pattern: one character of a word. JS `\b` only knows those of ASCII. */
export const IN_WORD = `(?:[^\\s\\p{P}\\p{S}\\p{C}${WITHOUT_SPACES}]|_)`;
const HYPHEN = "[-\u2010\u2011]";

/**
 * A hyphen joins two words into one, and so does an apostrophe before the rest
 * of a word, such as in "don't". After the apostrophe of "d'água" or "l'eau"
 * another word starts, and the "'s" of a possessive is not part of the word. A
 * number goes on after its point or comma.
 */
const STARTS = `(?<!${IN_WORD})(?<!${IN_WORD}${HYPHEN})(?<!\\p{N}[.,])`;
const ENDS =
  `(?!${IN_WORD})(?!${HYPHEN}${IN_WORD})(?!['’](?!s(?!${IN_WORD}))${IN_WORD})` +
  `(?![.,]\\p{N})`;

const STARTS_WITHOUT_SPACES = new RegExp(`^[${WITHOUT_SPACES}]`, "u");
const ENDS_WITHOUT_SPACES = new RegExp(`[${WITHOUT_SPACES}]$`, "u");

/** A pattern, for the flags `iu`, of a word or expression that stands alone. */
function wholeWord(words: string): string {
  const pattern = words
    .replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")
    .replace(/['’]/g, "['’]")
    .replace(/\s+/g, "\\s+");
  return [
    // There, nothing tells where a word starts or ends.
    STARTS_WITHOUT_SPACES.test(words) ? "" : STARTS,
    pattern,
    ENDS_WITHOUT_SPACES.test(words) ? "" : ENDS,
    // A mark belongs to the letter before it.
    "(?!\\p{M})",
  ].join("");
}

/** Gives what tells whether the text has a word or expression, in any case. */
export function wordTester(text: string): (words: string) => boolean {
  const key = wordKey(text);
  const composed = text.normalize("NFC");
  return (words) =>
    key.includes(wordKey(words)) &&
    new RegExp(wholeWord(words), "iu").test(composed);
}

/**
 * Puts the others in the place of the words, all at once: what was put there is
 * not replaced again. Where two of them start at the same point, the longest
 * wins. The keys are those of `wordKey`.
 */
export function replaceWords(
  text: string,
  replacements: ReadonlyMap<string, { words: string; by: string | null }>,
): string {
  // A Dicionário has no limit, and most of it is not in the text.
  const textKey = wordKey(text);
  const present = [...replacements]
    .filter(([key]) => textKey.includes(key))
    .sort(([one], [other]) => other.length - one.length);
  if (present.length === 0) return text;
  const pattern = present.map(([, { words }]) => wholeWord(words)).join("|");
  return text
    .normalize("NFC")
    .replace(
      new RegExp(pattern, "giu"),
      (found) => replacements.get(wordKey(found))?.by ?? found,
    );
}
