import { createContext, use } from "react";

/** The interface languages. `language.rs` picks one from the system. */
export type Language = "pt-BR" | "en";

/**
 * The texts of one screen in every interface language. Each screen keeps its
 * own next to it, in `strings.ts`. A text with values in it is a function.
 */
export type Strings<Texts> = Readonly<Record<Language, Texts>>;

/** Requires every language to have exactly the texts of `pt-BR`. */
export function defineStrings<Texts>(
  strings: { "pt-BR": Texts } & Record<Language, NoInfer<Texts>>,
): Strings<Texts> {
  return strings;
}

export const LanguageContext = createContext<Language>("en");

export function useStrings<Texts>(strings: Strings<Texts>): Texts {
  return strings[use(LanguageContext)];
}
