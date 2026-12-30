// `scripts/common-words.ts` runs this file with Node alone, so it imports nothing.

/**
 * What a word may end in, and what its base ends in then. The list of words has
 * the bases, and not all of the plurals and of the regular verb forms.
 */
const ENDINGS: readonly (readonly [
  endings: ReadonlySet<string>,
  base: string,
])[] = (
  [
    // Of both languages: plurals, the possessive, and English verbs.
    ["s es 's ed ing", ""],
    ["ed ing", "e"],
    // The regular verbs of Portuguese.
    [
      "o as a amos am ei aste ou aram ava avas ávamos avam arei arás ará " +
        "aremos arão aria arias aríamos ariam asse asses ássemos assem ares " +
        "armos arem ando ado ada ados adas e es emos em",
      "ar",
    ],
    [
      "o es e emos em i este eu eram ia ias íamos iam erei erás erá eremos " +
        "erão eria erias eríamos eriam esse esses êssemos essem eres ermos " +
        "erem endo ido ida idos idas a as amos am",
      "er",
    ],
    [
      "o es e imos em i iste iu iram ia ias íamos iam irei irás irá iremos " +
        "irão iria irias iríamos iriam isse isses íssemos issem ires irmos " +
        "irem indo ido ida idos idas a as amos am",
      "ir",
    ],
  ] as const
).map(([endings, base]) => [new Set(endings.split(" ")), base]);

const LONGEST_ENDING = Math.max(
  ...ENDINGS.flatMap(([endings]) => [...endings].map(({ length }) => length)),
);

/** A Portuguese verb with its pronoun, such as "mandou-me" or "fazê-lo". */
export const WITH_PRONOUN = /-(?:me|te|se|lhes?|[nv]os|[ln]?[oa]s?)$/;

/** The words that this one may be a form of. */
export function basesOf(word: string): string[] {
  const bases: string[] = [];
  // A shorter stem would say nothing.
  const shortest = Math.max(3, word.length - LONGEST_ENDING);
  for (let length = shortest; length < word.length; length++) {
    const stem = word.slice(0, length);
    const ending = word.slice(length);
    for (const [endings, base] of ENDINGS) {
      if (endings.has(ending)) bases.push(stem + base);
    }
  }
  return bases;
}
