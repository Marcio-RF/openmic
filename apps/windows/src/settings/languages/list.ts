import { VERIFIED_LANGUAGES, WHISPER_LANGUAGES } from "@openmic/core";
import type { Language } from "../../language";
import type { Options } from "../general/options";

/** The order is that of the preference: the first is the Idioma principal. */
export function moveUp(
  languages: readonly string[],
  language: string,
): string[] {
  const index = languages.indexOf(language);
  if (index < 1) return [...languages];
  const others = languages.filter((each) => each !== language);
  return others.toSpliced(index - 1, 0, language);
}

export function remove(
  languages: readonly string[],
  language: string,
): string[] {
  return languages.filter((each) => each !== language);
}

/** What the user does with the list. */
export interface LanguageActions {
  add: (language: string) => Promise<void>;
  moveUp: (language: string) => Promise<void>;
  remove: (language: string) => Promise<void>;
}

/**
 * Each one changes the list that is there by then, and not the one on the screen,
 * which a quick click may find without the change of the click before.
 */
export function languageActions(
  options: Pick<Options, "change">,
): LanguageActions {
  const change = (edit: (languages: string[]) => string[]) =>
    options.change(({ languages }) => ({ languages: edit(languages) }));
  return {
    add: (language) =>
      change((languages) => [...new Set([...languages, language])]),
    moveUp: (language) => change((languages) => moveUp(languages, language)),
    remove: (language) =>
      change((languages) => {
        const left = remove(languages, language);
        // There is always an Idioma principal.
        return left.length > 0 ? left : languages;
      }),
  };
}

export const isVerified = (language: string): boolean =>
  VERIFIED_LANGUAGES.includes(language);

/** The languages that can still be added, by their name in the interface. */
export function languagesToAdd(
  languages: readonly string[],
  shownIn: Language,
): { language: string; name: string }[] {
  return WHISPER_LANGUAGES.filter((language) => !languages.includes(language))
    .map((language) => ({ language, name: languageName(language, shownIn) }))
    .sort((one, other) => one.name.localeCompare(other.name, shownIn));
}

/**
 * WebView2 has no name for these two, seen in version 159. Node has them, so no
 * test tells if another one is missing: the settings would show its code.
 */
const NAMES: Readonly<Record<string, Readonly<Record<Language, string>>>> = {
  ba: { "pt-BR": "Bashkir", en: "Bashkir" },
  bo: { "pt-BR": "Tibetano", en: "Tibetan" },
};

/** The name of a Whisper code, to show alone. */
export function languageName(language: string, shownIn: Language): string {
  const name =
    NAMES[language]?.[shownIn] ??
    new Intl.DisplayNames([shownIn], { type: "language" }).of(language) ??
    language;
  return name.charAt(0).toLocaleUpperCase(shownIn) + name.slice(1);
}
