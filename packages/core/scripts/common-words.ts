// Makes `src/common-words.json` from the sentences of Tatoeba:
//   node packages/core/scripts/common-words.ts <por.tsv> <eng.tsv>
//
// They are the files of https://downloads.tatoeba.org/exports/per_language/
// (`por/por_sentences.tsv.bz2` and `eng/eng_sentences.tsv.bz2`), decompressed.
// Only which words are frequent comes from them, and no sentence. See `NOTICE`.
import { createReadStream, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { basesOf, WITH_PRONOUN } from "../src/word-forms.ts";

const [portuguese, english] = process.argv.slice(2);
if (!portuguese || !english) throw new Error("Give the two files of sentences");

/** Always with a capital in English, or rare in sentences written to teach. */
const ALSO =
  "i monday tuesday wednesday thursday friday saturday sunday january february " +
  "march april may june july august september october november december " +
  "janeiro fevereiro março abril maio junho julho agosto setembro outubro " +
  "novembro dezembro planilha boleto fatura prazo orçamento contrato relatório " +
  "reunião cronograma protocolo cadastro login logout senha notebook wi-fi " +
  "e-mail online offline link site blog feedback deadline backlog roadmap " +
  "sprint onboarding dashboard spreadsheet workflow rollout deploy debug " +
  "debugged refactor commit merge branch release update upgrade upload " +
  "download backup template layout design marketing stakeholder benchmark " +
  "startup cloud podcast newsletter webinar chat app bug";

/** The words that appear so many times, and mostly without a capital. */
async function frequentWords(
  file: string,
  atLeast: number,
  alphabet: RegExp,
): Promise<string[]> {
  const times = new Map<string, number>();
  /** Above zero for a word that is mostly in lowercase inside a sentence. */
  const balance = new Map<string, number>();
  const count = (words: Map<string, number>, word: string, by: number) =>
    words.set(word, (words.get(word) ?? 0) + by);
  for await (const line of createInterface(createReadStream(file))) {
    const sentence = (line.split("\t")[2] ?? "")
      .normalize("NFC")
      .replace(/’/g, "'");
    for (const { 0: found, index } of sentence.matchAll(
      /\p{L}+(?:['-]\p{L}+)*/gu,
    )) {
      const word = found.toLowerCase();
      count(times, word, 1);
      // The first word has a capital anyway.
      const isFirst = /(?:^|[.!?…:"“”«—–-])\s*$/.test(sentence.slice(0, index));
      if (!isFirst) count(balance, word, /^\p{Ll}/u.test(found) ? 1 : -1);
    }
  }
  return [...times]
    .filter(
      ([word, found]) =>
        found >= atLeast &&
        (balance.get(word) ?? 0) > 0 &&
        alphabet.test(word) &&
        !WITH_PRONOUN.test(word),
    )
    .map(([word]) => word);
}

const all = new Set([
  ...(await frequentWords(portuguese, 3, /^[a-zàáâãçéêíóôõúü'-]+$/)),
  ...(await frequentWords(english, 12, /^[a-z'-]+$/)),
  ...ALSO.split(" "),
]);

// Leaves out what the endings give back, from the longest to the shortest.
const kept = new Set(all);
const isKept = (word: string) =>
  kept.has(word) || basesOf(word).some((base) => kept.has(base));
for (const word of [...all].sort((a, b) => b.length - a.length)) {
  kept.delete(word);
  if (!isKept(word)) kept.add(word);
}
// The base of a word may have been left out after it.
let lost: string[];
do {
  lost = [...all].filter((word) => !isKept(word));
  for (const word of lost) kept.add(word);
} while (lost.length > 0);

const words = [...kept].sort().join(" ");
const file = new URL("../src/common-words.json", import.meta.url);
writeFileSync(file, `${JSON.stringify({ words }, null, 2)}\n`);
console.log(
  `${String(all.size)} words, ${String(kept.size)} kept, ${String(words.length)} characters`,
);
