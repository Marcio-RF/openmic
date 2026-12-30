import {
  heardFormRefusal,
  takenBy,
  tidy,
  tidyHeardForms,
  type Dictionary,
  type Term,
  type TermRefusal,
} from "./dictionary";
import { isJsonObject, type JsonValue } from "./json";
import { wordKey } from "./whole-words";

// Types and not interfaces, which would not be a `JsonValue`.

/** A Termo in a file, without the last use, which is of the device. */
type FileTerm = Pick<Term, "spelling" | "heardForms" | "origin">;

/**
 * The Dicionário in a file, to go from one device to another. Files stay with
 * the users, so the format does not follow that of the stored document.
 */
export type DictionaryFile = {
  format: "openmic-dictionary";
  version: 1;
  terms: FileTerm[];
};

/** What of a valid file did not go in. */
export type ImportRefusal = {
  /** Of the Termo that was refused, or that is left without the Forma ouvida. */
  spelling: string;
  refusal:
    | Exclude<TermRefusal, { type: "repeated-spelling" | "not-found" }>
    /** The texts come cut. The one that is too long is the spelling if null. */
    | { type: "too-long"; heardForm: string | null };
};

export type DictionaryImport =
  | {
      type: "imported";
      /** All of the Dicionário, already stored. */
      terms: Term[];
      /** How many Termos are new. */
      added: number;
      /** How many were already there, and got Formas ouvidas. */
      joined: number;
      /** How many were already there, and got nothing. */
      unchanged: number;
      refused: ImportRefusal[];
    }
  /** Nothing changed: it is not a file of a Dicionário, or a part is wrong. */
  | { type: "invalid" }
  /** Nothing changed: a newer app made it. */
  | { type: "newer-version" }
  /** Nothing changed: it has more than anybody would write. */
  | { type: "too-large" };

const FORMAT = "openmic-dictionary";
const VERSION = 1;
/**
 * In a file, of spellings and Formas ouvidas together. No Ditado ends while they
 * are checked, which takes about a second for this many.
 */
const MAX_TEXTS = 5_000;
/** Of a spelling or Forma ouvida, in characters. */
const MAX_LENGTH = 200;

export async function exportDictionary(
  dictionary: Dictionary,
): Promise<DictionaryFile> {
  const terms = await dictionary.list();
  return {
    format: FORMAT,
    version: VERSION,
    terms: terms.map(({ spelling, heardForms, origin }) => ({
      spelling,
      heardForms,
      origin,
    })),
  };
}

export async function importDictionary(
  dictionary: Dictionary,
  file: JsonValue,
): Promise<DictionaryImport> {
  const read = readFile(file);
  if ("type" in read) return read;
  return dictionary.change<DictionaryImport>(({ terms }, now) => {
    const joined = join(terms, read.terms, now);
    const result = { type: "imported", ...joined } as const;
    return joined.added + joined.joined > 0
      ? { data: { terms: joined.terms }, result }
      : { result };
  });
}

/** The file may have anything, so all of it is checked before anything goes in. */
function readFile(
  file: JsonValue,
): { terms: FileTerm[] } | Exclude<DictionaryImport, { type: "imported" }> {
  if (!isJsonObject(file) || file.format !== FORMAT) return { type: "invalid" };
  const { version, terms } = file;
  if (Number.isInteger(version) && Number(version) > VERSION) {
    return { type: "newer-version" };
  }
  if (version !== VERSION || !Array.isArray(terms) || !terms.every(isFileTerm))
    return { type: "invalid" };
  const texts = terms.reduce(
    (sum, term) => sum + 1 + term.heardForms.length,
    0,
  );
  return texts > MAX_TEXTS ? { type: "too-large" } : { terms };
}

function isFileTerm(term: JsonValue): term is FileTerm {
  return (
    isJsonObject(term) &&
    typeof term.spelling === "string" &&
    Array.isArray(term.heardForms) &&
    term.heardForms.every((form) => typeof form === "string") &&
    (term.origin === "manual" || term.origin === "learned")
  );
}

/**
 * All the spellings go in before any Forma ouvida, so a Forma ouvida never keeps
 * a Termo of the same file out, in any order. A Termo that is already there keeps
 * its spelling and its origin, and is changed in place.
 */
function join(
  stored: readonly Term[],
  given: readonly FileTerm[],
  now: number,
) {
  const taken = takenBy(stored);
  const terms = [...stored];
  const byKey = new Map(terms.map((term) => [wordKey(term.spelling), term]));
  const refused: ImportRefusal[] = [];
  const refuse = (spelling: string, refusal: ImportRefusal["refusal"]) => {
    refused.push({ spelling: cut(spelling), refusal });
  };

  const placed: { term: Term; heardForms: string[] }[] = [];
  for (const { spelling: untidy, heardForms, origin } of given) {
    const spelling = tidy(untidy);
    const key = wordKey(spelling);
    let term = byKey.get(key);
    if (!term) {
      const refusal = spellingRefusal(spelling, taken.heardForms.get(key));
      if (refusal) {
        refuse(spelling, refusal);
        continue;
      }
      term = { spelling, heardForms: [], origin, lastUsedAt: now };
      terms.push(term);
      byKey.set(key, term);
      taken.spellings.set(key, spelling);
    }
    placed.push({ term, heardForms });
  }

  const changed = new Set<Term>();
  for (const { term, heardForms } of placed) {
    const { spelling } = term;
    for (const form of tidyHeardForms({ spelling, heardForms })) {
      const key = wordKey(form);
      if (taken.heardForms.get(key) === spelling) continue;
      const refusal = isTooLong(form)
        ? ({ type: "too-long", heardForm: cut(form) } as const)
        : heardFormRefusal(form, taken);
      // In another case, its own spelling is worth replacing.
      if (
        refusal &&
        !("spelling" in refusal && refusal.spelling === spelling)
      ) {
        refuse(spelling, refusal);
        continue;
      }
      term.heardForms.push(form);
      term.lastUsedAt = now;
      taken.heardForms.set(key, spelling);
      changed.add(term);
    }
  }

  const added = terms.length - stored.length;
  const joined = terms
    .slice(0, stored.length)
    .filter((term) => changed.has(term)).length;
  const inFile = new Set(placed.map(({ term }) => term)).size;
  const unchanged = inFile - added - joined;
  return { terms, added, joined, unchanged, refused };
}

function spellingRefusal(
  spelling: string,
  replacedBy: string | undefined,
): ImportRefusal["refusal"] | null {
  if (spelling === "") return { type: "no-spelling" };
  if (isTooLong(spelling)) return { type: "too-long", heardForm: null };
  return replacedBy === undefined
    ? null
    : { type: "spelling-is-heard-form", spelling: replacedBy };
}

const isTooLong = (text: string) => text.length > MAX_LENGTH;
const cut = (text: string) =>
  isTooLong(text) ? `${text.slice(0, MAX_LENGTH)}…` : text;
