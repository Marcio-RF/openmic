/**
 * Groq refuses a `prompt` of more than 224 tokens, and with it the whole Ditado.
 * Whisper keeps 223 of them, and puts a space before the first.
 */
const MAX_TOKENS = 220;

/**
 * The spellings that fit in the `prompt` of Whisper, in the order given. One that
 * does not fit gives its place to those after it.
 */
export function thatFitInPrompt(spellings: readonly string[]): string[] {
  let left = MAX_TOKENS;
  return spellings.filter((spelling) => {
    // No token counts as more than two letters.
    if (spelling.length / 2 > left) return false;
    const tokens = mostTokens(`, ${spelling}`);
    if (tokens > left) return false;
    left -= tokens;
    return true;
  });
}

/** What Whisper gets as `prompt`: only the spellings. Null without any. */
export function promptOf(spellings: readonly string[]): string | null {
  return spellings.length === 0 ? null : spellings.join(", ");
}

/**
 * The most tokens that the text can be, without the vocabulary of Whisper. It is
 * a ceiling and not an average: about twice the real number for names.
 *
 * A token is at least one byte of the UTF-8. Whisper joins two of them for as
 * long as the vocabulary has the pair, so two letters that are a token together
 * are never two tokens of one letter side by side. The worst text alternates
 * tokens of one letter and of two.
 */
export function mostTokens(text: string): number {
  /** The most until here, by whether the last token is of one letter alone. */
  let alone = 0;
  let together = 0;
  let mostBefore = 0;
  let previous = "";
  for (const character of text) {
    const most = Math.max(alone, together);
    const joins = isOneToken(previous + character);
    const next = (joins ? together : most) + bytesOf(character);
    together = previous === "" ? 0 : mostBefore + 1;
    alone = next;
    mostBefore = most;
    previous = character;
  }
  return Math.max(alone, together);
}

/**
 * Of the pairs in the vocabulary of Whisper, those that a short rule tells: a
 * space before a letter, and two letters of which one is a vowel, but for a few.
 */
function isOneToken(pair: string): boolean {
  return (
    /^ [a-z]$/i.test(pair) ||
    (/^(?:[aeiou][a-z]|[a-z][aeiou])$/.test(pair) &&
      !/^(?:aq|eo|eq|iq|iw|oq|uq|qa|qe|qo|xu)$/.test(pair))
  );
}

function bytesOf(character: string): number {
  const code = character.codePointAt(0) ?? 0;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
}
