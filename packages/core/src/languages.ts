/** The languages of Whisper: its code, and the name that Groq gives when it detects one. */
const NAMES: Readonly<Record<string, string>> = {
  af: "afrikaans",
  am: "amharic",
  ar: "arabic",
  as: "assamese",
  az: "azerbaijani",
  ba: "bashkir",
  be: "belarusian",
  bg: "bulgarian",
  bn: "bengali",
  bo: "tibetan",
  br: "breton",
  bs: "bosnian",
  ca: "catalan",
  cs: "czech",
  cy: "welsh",
  da: "danish",
  de: "german",
  el: "greek",
  en: "english",
  es: "spanish",
  et: "estonian",
  eu: "basque",
  fa: "persian",
  fi: "finnish",
  fo: "faroese",
  fr: "french",
  gl: "galician",
  gu: "gujarati",
  ha: "hausa",
  haw: "hawaiian",
  he: "hebrew",
  hi: "hindi",
  hr: "croatian",
  ht: "haitian creole",
  hu: "hungarian",
  hy: "armenian",
  id: "indonesian",
  is: "icelandic",
  it: "italian",
  ja: "japanese",
  jw: "javanese",
  ka: "georgian",
  kk: "kazakh",
  km: "khmer",
  kn: "kannada",
  ko: "korean",
  la: "latin",
  lb: "luxembourgish",
  ln: "lingala",
  lo: "lao",
  lt: "lithuanian",
  lv: "latvian",
  mg: "malagasy",
  mi: "maori",
  mk: "macedonian",
  ml: "malayalam",
  mn: "mongolian",
  mr: "marathi",
  ms: "malay",
  mt: "maltese",
  my: "myanmar",
  ne: "nepali",
  nl: "dutch",
  nn: "nynorsk",
  no: "norwegian",
  oc: "occitan",
  pa: "punjabi",
  pl: "polish",
  ps: "pashto",
  pt: "portuguese",
  ro: "romanian",
  ru: "russian",
  sa: "sanskrit",
  sd: "sindhi",
  si: "sinhala",
  sk: "slovak",
  sl: "slovenian",
  sn: "shona",
  so: "somali",
  sq: "albanian",
  sr: "serbian",
  su: "sundanese",
  sv: "swedish",
  sw: "swahili",
  ta: "tamil",
  te: "telugu",
  tg: "tajik",
  th: "thai",
  tk: "turkmen",
  tl: "tagalog",
  tr: "turkish",
  tt: "tatar",
  uk: "ukrainian",
  ur: "urdu",
  uz: "uzbek",
  vi: "vietnamese",
  yi: "yiddish",
  yo: "yoruba",
  yue: "cantonese",
  zh: "chinese",
};

/** The codes that Whisper takes in `language`. */
export const WHISPER_LANGUAGES: readonly string[] = Object.keys(NAMES);

/** The ones that the project tested. The others are "não verificados". */
export const VERIFIED_LANGUAGES: readonly string[] = ["pt", "en"];

/** The codes of a system that Whisper knows by another one. */
const ALIASES: Readonly<Record<string, string>> = {
  fil: "tl",
  jv: "jw",
  nb: "no",
};

/**
 * The Whisper code of the language that Groq detected, or null if it is not one.
 * Groq gives the name in English, but a code serves too.
 */
export function detectedLanguage(language: unknown): string | null {
  if (typeof language !== "string") return null;
  const detected = language.trim().toLowerCase();
  const isDetected = (code: string) =>
    code === detected || NAMES[code] === detected;
  return WHISPER_LANGUAGES.find(isDetected) ?? null;
}

/** The Whisper code of a tag such as `pt-BR`, or null if it has none. */
function whisperLanguage(tag: string): string | null {
  const language = tag.split(/[-_]/)[0]?.toLowerCase() ?? "";
  const code = ALIASES[language] ?? language;
  return WHISPER_LANGUAGES.includes(code) ? code : null;
}

/**
 * The Idiomas do usuário: Whisper codes in the order of preference, never empty
 * and without repetition. The first is the Idioma principal.
 */
export type UserLanguages = [string, ...string[]];

export function areUserLanguages(value: unknown): value is UserLanguages {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    new Set(value).size === value.length &&
    value.every((language) => WHISPER_LANGUAGES.includes(language as string))
  );
}

/**
 * What the list has until the user declares others. English is for a system in a
 * language that Whisper does not know, as in the interface.
 */
export function languagesOfSystem(tag: string): UserLanguages {
  return [whisperLanguage(tag) ?? "en"];
}
