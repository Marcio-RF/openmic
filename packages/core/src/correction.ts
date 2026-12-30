import { isCommonWord } from "./common-words";
import type { Dictionary, Term } from "./dictionary";
import { IN_WORD, WITHOUT_SPACES } from "./whole-words";

/** What the user made of a text that a Ditado put in a field. */
export interface Correction {
  /** The text of the Ditado, as it went in. */
  insertedText: string;
  /**
   * What was in the field right after that, with the inserted text, before the
   * user changed anything. It tells the words of the Ditado from those around.
   */
  fieldTextBefore: string;
  /**
   * What is in the field now. Of a long one, here and above, only a part, which
   * must begin and end with a whole word.
   */
  fieldText: string;
}

/** A shorter word is not learned. */
const FEWEST_LETTERS = 3;

/**
 * Of a dictated word and one of the field: about 4 minutes of speech in a field of
 * 20,000 characters. More would hold the core for too long, so nothing is learned.
 */
const MOST_PAIRS = 2_000_000;

/**
 * How many words on each side of the inserted text are looked for with it. They
 * hold the place of their own, so that none is taken for a dictated one.
 */
const WORDS_AROUND = 20;

/** Stores each new spelling. Gives the Termos that went in. */
export async function learnFrom(
  dictionary: Pick<Dictionary, "add">,
  correction: Correction,
): Promise<Term[]> {
  const learned: Term[] = [];
  for (const spelling of correctedSpellings(correction)) {
    const change = await dictionary.add(
      { spelling, heardForms: [] },
      "learned",
    );
    // Refused, it already is a Termo, or a Forma ouvida that is always replaced.
    const term = change.type === "stored" ? change.terms.at(-1) : undefined;
    if (term) learned.push(term);
  }
  return learned;
}

/**
 * The new spellings of the dictated words that the user corrected, each one once.
 *
 * It finds the inserted text, and some words around it, among the words that the
 * field has now, with what changed in them. A word like the dictated one counts
 * anywhere. One that is not like it only counts alone between two words that
 * stayed, or it could be of a sentence that was written again.
 */
export function correctedSpellings({
  insertedText,
  fieldTextBefore,
  fieldText,
}: Correction): string[] {
  const before = wordsOf(fieldTextBefore);
  const field = wordsOf(fieldText);
  const place = placeOf(wordsOf(insertedText), before, field);
  if (!place) return [];
  const firstAround = Math.max(0, place.from - WORDS_AROUND);
  const words = before.slice(firstAround, place.to + WORDS_AROUND);
  const dictated = {
    from: place.from - firstAround,
    to: place.to - firstAround,
  };
  if (words.length * field.length > MOST_PAIRS) return [];
  const pairs = pairsOf(words, field);
  const first = pairs[0];
  const last = pairs.at(-1);
  if (!first || !last) return [];

  const isDictated = ({ from, to }: Place) =>
    from >= dictated.from && to <= dictated.to;
  /** The word that stands between the two in the place of a dictated one. */
  const alone = (
    { to, end }: Pick<Pair, "to" | "end">,
    { from, at }: Pick<Pair, "from" | "at">,
  ) =>
    from - to === 1 && at - end === 1 && isDictated({ from: to, to: from })
      ? field[end]
      : undefined;

  // Most of it was deleted or written again.
  if (!isMostOf(dictated, pairs)) return [];
  const isFound =
    pairs.some(({ isSame }) => isSame) ||
    first.at === 0 ||
    last.end === field.length;
  // Only a word that is like it, somewhere in the field.
  if (!isFound) return [];

  const corrected: (Word | undefined)[] = [];
  const ends = { from: words.length, at: field.length };
  let previous = { to: 0, end: 0 };
  for (const pair of pairs) {
    corrected.push(alone(previous, pair));
    // One word that became two is no spelling of a word.
    if (!pair.isSame && pair.end - pair.at === 1 && isDictated(pair))
      corrected.push(field[pair.at]);
    previous = pair;
  }
  corrected.push(alone(previous, ends));
  const spellings = corrected.flatMap((word) => (word ? [word.text] : []));
  return spellings.filter(isWorthLearning);
}

/** Positions of words, without the last one. */
interface Place {
  from: number;
  to: number;
}

/**
 * Where the inserted text was in the field before the user changed it. If it was
 * there more than once, it is the one that changed.
 */
function placeOf(
  inserted: readonly Word[],
  before: readonly Word[],
  field: readonly Word[],
): Place | null {
  const { length } = inserted;
  if (length === 0 || length * before.length > MOST_PAIRS) return null;
  const firstChange = before.findIndex(
    ({ key }, index) => key !== field[index]?.key,
  );
  let place: Place | null = null;
  for (let from = 0; from + length <= before.length; from++) {
    if (!inserted.every(({ key }, index) => key === before[from + index]?.key))
      continue;
    place = { from, to: from + length };
    if (place.to > firstChange) break;
  }
  if (place) return place;

  // The app may have changed it, or the part that was read may not have all of it.
  const pairs = pairsOf(inserted, before);
  const first = pairs[0];
  const last = pairs.at(-1);
  if (!first || !last || !isMostOf({ from: 0, to: length }, pairs)) return null;
  return {
    from: Math.max(0, first.at - first.from),
    to: Math.min(before.length, last.end + length - last.to),
  };
}

/** Whether at least half of the words of the place are in the pairs. */
function isMostOf(place: Place, pairs: readonly Pair[]): boolean {
  const found = pairs.reduce((sum, { from, to }) => {
    const both = Math.min(to, place.to) - Math.max(from, place.from);
    return sum + Math.max(0, both);
  }, 0);
  return found * 2 >= place.to - place.from;
}

function isWorthLearning(spelling: string): boolean {
  const letters = spelling.match(/\p{L}/gu)?.length ?? 0;
  return (
    letters >= FEWEST_LETTERS &&
    // An address says more about somebody than a Termo should.
    !spelling.includes("@") &&
    !isCommonWord(spelling)
  );
}

interface Word {
  /** As it is written. */
  text: string;
  /** Two words are the same only if this is: only the kind of apostrophe is not in it. */
  key: string;
  /** What tells how alike two words are: neither case, accents nor signs. */
  letters: string;
  /** Which letters it has, one bit for each, with some in the same bit. */
  mask: number;
}

/**
 * A word goes on after a hyphen, an apostrophe or an @, and after a point that
 * no new sentence follows. In a script without spaces, nothing tells where a word
 * ends, so each character is one.
 */
const WORD = new RegExp(
  `${IN_WORD}+(?:(?:[\\-\u2010\u2011'’@]|\\.(?=[\\p{Ll}\\p{N}]))${IN_WORD}+)*` +
    `(?:\\+\\+|#)?|[${WITHOUT_SPACES}]\\p{M}*`,
  "gu",
);

function wordsOf(text: string): Word[] {
  const words = text.normalize("NFC").match(WORD) ?? [];
  return words.map((found) => {
    // It is not part of the word.
    const word = found.replace(/(?<=.)['’]s$/, "");
    const plain = word.normalize("NFD").toLowerCase();
    const letters = plain.replace(/[^\p{L}\p{N}]/gu, "") || plain;
    return {
      text: word,
      key: word.replace(/’/g, "'"),
      letters,
      mask: maskOf(letters),
    };
  });
}

function maskOf(letters: string): number {
  let mask = 0;
  for (let at = 0; at < letters.length; at++) {
    mask |= 1 << (letters.charCodeAt(at) & 31);
  }
  return mask;
}

/**
 * From 0, for the same letters, to 1: the part of the longest one that changes.
 * Null for more than half, when nothing says that one was meant for the other.
 */
function difference(one: Word, other: Word): number | null {
  if (!mayBeAlike(one.letters.length, one.mask, other)) return null;
  const longest = Math.max(one.letters.length, other.letters.length);
  const changes = distance(one.letters, other.letters);
  return changes * 2 > longest ? null : changes / longest;
}

/** Quick, because nearly all the words of a field are not like a dictated one. */
function mayBeAlike(length: number, mask: number, other: Word): boolean {
  const longest = Math.max(length, other.letters.length);
  return (
    Math.abs(length - other.letters.length) * 2 <= longest &&
    // One change puts in or takes out two kinds of letter at the most.
    bitsIn(mask ^ other.mask) <= longest
  );
}

function bitsIn(mask: number): number {
  let bits = 0;
  for (let left = mask; left !== 0; left &= left - 1) bits++;
  return bits;
}

/** How many letters to put in, take out or change (Levenshtein). */
function distance(one: string, other: string): number {
  let row = Array.from({ length: other.length + 1 }, (_, at) => at);
  for (let i = 1; i <= one.length; i++) {
    const next = [i];
    for (let j = 1; j <= other.length; j++) {
      const change = one[i - 1] === other[j - 1] ? 0 : 1;
      next.push(
        Math.min(
          (row[j - 1] ?? 0) + change,
          (row[j] ?? 0) + 1,
          (next[j - 1] ?? 0) + 1,
        ),
      );
    }
    row = next;
  }
  return row[other.length] ?? 0;
}

/** Words of a text, and what stands for them in the field. */
interface Pair extends Place {
  /** The positions of the words in the field, without the last one. */
  at: number;
  end: number;
  isSame: boolean;
}

/** What may come next in the two texts: how many words of each it takes. */
const STEPS = [
  { name: "deleted", words: 1, now: 0 },
  { name: "added", words: 0, now: 1 },
  { name: "other", words: 1, now: 1 },
  { name: "same", words: 1, now: 1 },
  { name: "alike", words: 1, now: 1 },
  { name: "joined", words: 2, now: 1 },
  { name: "split", words: 1, now: 2 },
] as const;
const [DELETED, ADDED, OTHER, SAME, ALIKE, JOINED, SPLIT] = [
  0, 1, 2, 3, 4, 5, 6,
];

/** To take one word out and to put another in costs more than to change it. */
const COST = { deleted: 2, added: 2, other: 3, alike: 1, joined: 1.5 };
/** Of a `difference` of 1, more than the cost of the step. */
const DIFFERENCE_COST = 2;

/**
 * The cheapest way to make a part of the field out of the text: an alignment of
 * all of the one with any part of the other.
 */
function pairsOf(text: readonly Word[], field: readonly Word[]): Pair[] {
  const width = field.length + 1;
  const steps = new Uint8Array((text.length + 1) * width);
  // What comes before the text in the field costs nothing.
  let row = new Float64Array(width);
  let twoAbove = row;
  text.forEach((word, index) => {
    const i = index + 1;
    const next = new Float64Array(width);
    const wordBefore = text[index - 1];
    const fromOne = remembered((now) => difference(word, now));
    const fromTwo = remembered((now) =>
      wordBefore ? differenceJoined(wordBefore, word, now) : null,
    );
    const inTwo = remembered((now, nowBefore) =>
      nowBefore ? differenceJoined(nowBefore, now, word) : null,
    );
    next[0] = i * COST.deleted;
    for (let j = 1; j < width; j++) {
      const now = field[j - 1];
      if (!now) break;
      const above = row[j - 1] ?? 0;
      let step = DELETED;
      let least = (row[j] ?? 0) + COST.deleted;
      const added = (next[j - 1] ?? 0) + COST.added;
      if (added < least) [step, least] = [ADDED, added];
      if (word.key === now.key) {
        if (above < least) [step, least] = [SAME, above];
      } else {
        const unlike = fromOne(now);
        const cost =
          above +
          (unlike === null
            ? COST.other
            : COST.alike + unlike * DIFFERENCE_COST);
        if (cost < least) {
          [step, least] = [unlike === null ? OTHER : ALIKE, cost];
        }
      }
      const joined = (twoAbove[j - 1] ?? 0) + COST.joined;
      // It would be no use to look at the letters when it already costs more.
      if (wordBefore && joined < least) {
        const unlike = fromTwo(now);
        const cost = joined + (unlike ?? 0) * DIFFERENCE_COST;
        if (unlike !== null && cost < least) [step, least] = [JOINED, cost];
      }
      const nowBefore = field[j - 2];
      const split = (row[j - 2] ?? 0) + COST.joined;
      if (nowBefore && split < least) {
        const unlike = inTwo(now, nowBefore);
        const cost = split + (unlike ?? 0) * DIFFERENCE_COST;
        if (unlike !== null && cost < least) [step, least] = [SPLIT, cost];
      }
      next[j] = least;
      steps[i * width + j] = step;
    }
    [twoAbove, row] = [row, next];
  });

  // Nor does what comes after it.
  let at = row.indexOf(row.reduce((least, cost) => Math.min(least, cost)));
  const pairs: Pair[] = [];
  for (let i = text.length; i > 0;) {
    const { name, words, now } = STEPS[steps[i * width + at] ?? 0] ?? STEPS[0];
    if (name !== "deleted" && name !== "added" && name !== "other") {
      const isSame = name === "same";
      pairs.push({ from: i - words, to: i, at: at - now, end: at, isSame });
    }
    i -= words;
    at -= now;
  }
  return pairs.reverse();
}

/** The same words come again and again in a text. */
function remembered(
  find: (now: Word, nowBefore?: Word) => number | null,
): typeof find {
  const known = new Map<string, number | null>();
  return (now, nowBefore) => {
    const key = nowBefore ? `${nowBefore.key} ${now.key}` : now.key;
    let found = known.get(key);
    if (found === undefined) {
      found = find(now, nowBefore);
      known.set(key, found);
    }
    return found;
  };
}

/**
 * The `difference` of two words together from another one. Null too if one of
 * the two alone is as close to it.
 */
function differenceJoined(one: Word, two: Word, other: Word): number | null {
  const length = one.letters.length + two.letters.length;
  if (!mayBeAlike(length, one.mask | two.mask, other)) return null;
  const letters = one.letters + two.letters;
  const changes = distance(letters, other.letters);
  const longest = Math.max(length, other.letters.length);
  const isCloser = [one, two].every(
    (word) => distance(word.letters, other.letters) > changes,
  );
  return isCloser && changes * 2 <= longest ? changes / longest : null;
}
