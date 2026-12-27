/** The codes that Whisper takes in `language`. */
const WHISPER_LANGUAGES = new Set(
  (
    "af am ar as az ba be bg bn bo br bs ca cs cy da de el en es et eu fa fi " +
    "fo fr gl gu ha haw he hi hr ht hu hy id is it ja jw ka kk km kn ko la lb " +
    "ln lo lt lv mg mi mk ml mn mr ms mt my ne nl nn no oc pa pl ps pt ro ru " +
    "sa sd si sk sl sn so sq sr su sv sw ta te tg th tk tl tr tt uk ur uz vi " +
    "yi yo yue zh"
  ).split(" "),
);

/** The codes of a system that Whisper knows by another one. */
const ALIASES: Readonly<Record<string, string>> = {
  fil: "tl",
  jv: "jw",
  nb: "no",
};

/** The Whisper code of a tag such as `pt-BR`, or null if it has none. */
export function whisperLanguage(tag: string): string | null {
  const language = tag.split(/[-_]/)[0]?.toLowerCase() ?? "";
  const code = ALIASES[language] ?? language;
  return WHISPER_LANGUAGES.has(code) ? code : null;
}
