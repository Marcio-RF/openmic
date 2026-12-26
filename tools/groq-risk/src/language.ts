const names = new Intl.DisplayNames(["en"], {
  type: "language",
  fallback: "none",
});

/** ISO 639 codes that stand for no particular language. */
const NOT_LANGUAGES = new Set(["mis", "mul", "und", "zxx"]);

/**
 * The lowercase English name of the language of a tag such as `pt` or `pt-BR`,
 * without the region, or `null` when there is no such language.
 */
export function languageOfTag(tag: string): string | null {
  try {
    const { language } = new Intl.Locale(tag);
    if (NOT_LANGUAGES.has(language)) return null;
    return names.of(language)?.toLowerCase() ?? null;
  } catch {
    return null; // Not a well-formed tag.
  }
}

/**
 * The language as a lowercase English name, whether it came as a name or as an
 * ISO 639 code. Anything that does not look like a language is `null`, because
 * the result goes into a public comment.
 */
export function normalizeLanguage(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const language = raw.trim().toLowerCase();
  if (!/^[a-z][a-z -]{1,29}$/.test(language)) return null;
  return /^[a-z]{2,3}$/.test(language)
    ? (languageOfTag(language) ?? language)
    : language;
}

/** What the Termos in the prompt did to the detected language. */
export type PromptEffect =
  | "unchanged"
  /** Changed, but not with Termos in the detected language: their language did it. */
  | "other language only"
  /** Changed whatever the language of the Termos. */
  | "any prompt"
  | "own language only"
  | "changed without control"
  | "unknown";

/** Each argument is a detected language, or `null` when there is none. */
export function judgePrompt(
  withoutPrompt: string,
  withOtherLanguage: string | null,
  withOwnLanguage: string | null,
): PromptEffect {
  if (withOtherLanguage === null) return "unknown";
  const ownChanged =
    withOwnLanguage !== null && withOwnLanguage !== withoutPrompt;
  if (withOtherLanguage === withoutPrompt) {
    return ownChanged ? "own language only" : "unchanged";
  }
  if (withOwnLanguage === null) return "changed without control";
  return ownChanged ? "any prompt" : "other language only";
}
