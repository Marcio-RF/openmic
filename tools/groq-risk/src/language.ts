const names = new Intl.DisplayNames(["en"], { type: "language" });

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
    ? (names.of(language) ?? language).toLowerCase()
    : language;
}

export type Comparison = "changed" | "unchanged" | "unknown";

export function compareDetection(
  before: string | null,
  after: string | null,
): Comparison {
  if (before === null || after === null) return "unknown";
  return before === after ? "unchanged" : "changed";
}
