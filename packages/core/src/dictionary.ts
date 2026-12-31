import { isCommonWord } from "./common-words";
import {
  requiredDocument,
  type Changed,
  type DocumentDefinition,
} from "./documents";
import { isJsonObject, type JsonValue } from "./json";
import type { Ports } from "./ports";
import { thatFitInPrompt } from "./prompt";
import { replaceWords, wordKey, wordTester } from "./whole-words";

// Types and not interfaces, which would not be a `JsonValue`.

/** A word or expression that the user wants written in one way. */
export type Term = {
  /** No other Termo has it, in any case, so it also tells which Termo this is. */
  spelling: string;
  /** The wrong spellings that are always replaced by the right one. */
  heardForms: string[];
  /** `learned` when the user corrected the word in the field. */
  origin: "manual" | "learned";
  /**
   * When it last was in the final text of a Ditado, was added or was edited, in
   * milliseconds since the Unix epoch.
   */
  lastUsedAt: number;
};

/** What the user gives of a Termo. */
export type TermInput = Pick<Term, "spelling" | "heardForms">;

/** Why a Termo does not go in. The `spelling` is that of the Termo in the way. */
export type TermRefusal =
  | { type: "no-spelling" }
  | { type: "repeated-spelling"; spelling: string }
  /** It would always be replaced by that of the other. */
  | { type: "spelling-is-heard-form"; spelling: string }
  /** Or a number. The Ditado would replace what the user meant to say. */
  | { type: "common-word"; heardForm: string }
  /** It is a Forma ouvida of the other, or its spelling. */
  | { type: "heard-form-taken"; heardForm: string; spelling: string }
  /** The Termo to edit was removed meanwhile. */
  | { type: "not-found" };

export type TermChange =
  /** All the Termos, already stored. */
  | { type: "stored"; terms: Term[] }
  /** Nothing changed. */
  | { type: "refused"; refusal: TermRefusal };

export type DictionaryData = {
  /** In the order they came in. */
  terms: Term[];
};

const DICTIONARY: DocumentDefinition<DictionaryData> = {
  name: "dictionary",
  initial: { terms: [] },
  isValid: (data) =>
    isJsonObject(data) && Array.isArray(data.terms) && data.terms.every(isTerm),
  migrations: [],
};

function isTerm(term: JsonValue): boolean {
  return (
    isJsonObject(term) &&
    typeof term.spelling === "string" &&
    term.spelling !== "" &&
    Array.isArray(term.heardForms) &&
    term.heardForms.every((form) => typeof form === "string" && form !== "") &&
    (term.origin === "manual" || term.origin === "learned") &&
    typeof term.lastUsedAt === "number"
  );
}

/** Who has each spelling and each Forma ouvida, by its `wordKey`. */
export interface Taken {
  /** The spelling of the Termo that has it. */
  spellings: Map<string, string>;
  heardForms: Map<string, string>;
}

export function takenBy(terms: readonly Term[]): Taken {
  const taken: Taken = { spellings: new Map(), heardForms: new Map() };
  for (const { spelling, heardForms } of terms) {
    taken.spellings.set(wordKey(spelling), spelling);
    for (const form of heardForms) {
      // If two had the same one, it would be of the first.
      const key = wordKey(form);
      if (!taken.heardForms.has(key)) taken.heardForms.set(key, spelling);
    }
  }
  return taken;
}

/** Why the Forma ouvida, already tidy, cannot be of a new Termo. Null if it can. */
export function heardFormRefusal(
  heardForm: string,
  others: Taken,
  isCommon = isCommonWord,
): Extract<TermRefusal, { heardForm: string }> | null {
  if (isCommon(heardForm)) return { type: "common-word", heardForm };
  const key = wordKey(heardForm);
  const spelling = others.spellings.get(key) ?? others.heardForms.get(key);
  return spelling === undefined
    ? null
    : { type: "heard-form-taken", heardForm, spelling };
}

/** Without the spaces and the line breaks that nobody sees. */
export function tidy(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
}

/** Tidy, without the empty, the repeated and the one that is right already. */
export function tidyHeardForms({ spelling, heardForms }: TermInput): string[] {
  const forms = new Map<string, string>();
  const tidySpelling = tidy(spelling);
  for (const form of heardForms.map(tidy)) {
    const key = wordKey(form);
    // In another case, it is worth replacing.
    if (form === "" || form === tidySpelling || forms.has(key)) continue;
    forms.set(key, form);
  }
  return [...forms.values()];
}

/**
 * Why the spelling, already tidy, cannot be of a new Termo. Null if it can, or if
 * another Termo has it, which each caller treats in its own way.
 */
export function spellingRefusal(
  spelling: string,
  { heardForms }: Taken,
): Extract<
  TermRefusal,
  { type: "no-spelling" | "spelling-is-heard-form" }
> | null {
  if (spelling === "") return { type: "no-spelling" };
  const replacedBy = heardForms.get(wordKey(spelling));
  return replacedBy === undefined
    ? null
    : { type: "spelling-is-heard-form", spelling: replacedBy };
}

/** The Termo as it is stored, or why it does not go in with the others. */
function checkTerm(input: TermInput, others: Taken): TermInput | TermRefusal {
  const spelling = tidy(input.spelling);
  const refused = spellingRefusal(spelling, others);
  const repeated = others.spellings.get(wordKey(spelling));
  // The Termo that has it may also have it, in another case, as a Forma ouvida.
  if (repeated !== undefined && refused?.type !== "no-spelling") {
    return { type: "repeated-spelling", spelling: repeated };
  }
  if (refused) return refused;
  const heardForms = tidyHeardForms(input);
  for (const form of heardForms) {
    const refusal = heardFormRefusal(form, others);
    if (refusal) return refusal;
  }
  return { spelling, heardForms };
}

/** What the Termos do in a Ditado. */
export interface DictationTerms {
  /** For the `prompt` of Whisper and for the Limpeza, the last used first. */
  spellings: string[];
  /** Puts the right spellings in the place of the Formas ouvidas. */
  correct(text: string): string;
}

export interface Dictionary {
  /** Rejects when it cannot be read. */
  list(): Promise<Term[]>;
  add(input: TermInput, origin: Term["origin"]): Promise<TermChange>;
  /** The Termo is found by its spelling until now. */
  edit(change: { spelling: string; term: TermInput }): Promise<TermChange>;
  /** Gives those that are left. */
  remove(spelling: string): Promise<Term[]>;
  /** Many Termos in one change. The caller checks them, and may change them. */
  change<R>(
    apply: (stored: DictionaryData, now: number) => Changed<DictionaryData, R>,
  ): Promise<R>;
  /** Never rejects: a Dicionário that cannot be read counts as an empty one. */
  forDictation(): Promise<DictationTerms>;
  /**
   * The Termos in the final text of a Ditado were used now. It is stored in the
   * background, and if that fails, only the order of the `prompt` is older.
   */
  noteUse(finalText: string): void;
}

/**
 * The Termos are work of the user, so a Dicionário that cannot be read is refused
 * and never written over. Only a Ditado goes on without it.
 */
export function dictionaryStore({
  storage,
  clock,
}: Pick<Ports, "storage" | "clock">): Dictionary {
  const document = requiredDocument(storage, DICTIONARY);

  /** Stores what `place` makes of the Termos, if the new one can go in. */
  const put = (
    input: TermInput,
    place: (terms: Term[]) => { index: number; origin: Term["origin"] } | null,
  ) =>
    document.change<TermChange>(({ terms }) => {
      const refused = (refusal: TermRefusal) => ({
        result: { type: "refused", refusal } as const,
      });
      const at = place(terms);
      if (!at) return refused({ type: "not-found" });
      const others = terms.filter((_, index) => index !== at.index);
      const checked = checkTerm(input, takenBy(others));
      if ("type" in checked) return refused(checked);
      const term = { ...checked, origin: at.origin, lastUsedAt: clock.now() };
      const changed = others.toSpliced(at.index, 0, term);
      return {
        data: { terms: changed },
        result: { type: "stored", terms: changed },
      };
    });

  return {
    list: async () => (await document.read()).terms,
    add: (input, origin) =>
      put(input, ({ length }) => ({ index: length, origin })),
    edit: ({ spelling, term }) =>
      put(term, (terms) => {
        const index = terms.findIndex((each) => each.spelling === spelling);
        const edited = terms[index];
        return edited ? { index, origin: edited.origin } : null;
      }),
    remove: (spelling) =>
      document.change(({ terms }) => {
        const left = terms.filter((term) => term.spelling !== spelling);
        return left.length === terms.length
          ? { result: terms }
          : { data: { terms: left }, result: left };
      }),
    change: (apply) => document.change((data) => apply(data, clock.now())),
    async forDictation() {
      const { terms } = await document.read().catch(() => ({ terms: [] }));
      return dictationTerms(terms);
    },
    noteUse(finalText) {
      const now = clock.now();
      const isInText = wordTester(finalText);
      document
        .change(({ terms }) => {
          const used = terms.filter(({ spelling }) => isInText(spelling));
          for (const term of used) term.lastUsedAt = now;
          return used.length > 0
            ? { data: { terms }, result: undefined }
            : { result: undefined };
        })
        .catch(() => undefined);
    },
  };
}

function dictationTerms(terms: readonly Term[]): DictationTerms {
  // Of two used at the same time, the one that came in last goes first.
  const byLastUse = [...terms]
    .reverse()
    .sort((one, other) => other.lastUsedAt - one.lastUsedAt);
  return {
    spellings: thatFitInPrompt(byLastUse.map(({ spelling }) => spelling)),
    correct(text) {
      const replacements = new Map<
        string,
        { words: string; by: string | null }
      >();
      // They stay as they are, even with a Forma ouvida inside.
      for (const { spelling } of terms) {
        replacements.set(wordKey(spelling), { words: spelling, by: null });
      }
      for (const { spelling, heardForms } of terms) {
        for (const form of heardForms) {
          const key = wordKey(form);
          // The core refuses one that is of two Termos.
          if (!replacements.get(key)?.by) {
            replacements.set(key, { words: form, by: spelling });
          }
        }
      }
      return replaceWords(text, replacements);
    },
  };
}
