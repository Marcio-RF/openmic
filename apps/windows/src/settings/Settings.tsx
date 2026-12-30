import type { ComponentType } from "react";
import { core } from "../core";
import { useStrings } from "../language";
import { openDictionaryFile, saveDictionaryFile } from "../native";
import { DictionarySection } from "./dictionary/DictionarySection";
import {
  createDictionaryFiles,
  type DictionaryFiles,
} from "./dictionary/files";
import { createTermList, type TermList } from "./dictionary/term-list";
import { appOptions } from "./general/app-options";
import { GeneralSection } from "./general/GeneralSection";
import type { Options } from "./general/options";
import { GroqKeySection } from "./groq-key/GroqKeySection";
import { createGroqKey, type GroqKey } from "./groq-key/key";
import { vault } from "./groq-key/vault";
import { LanguagesSection } from "./languages/LanguagesSection";
import { appHistory } from "./history/app-history";
import type { History } from "./history/history";
import { HistorySection } from "./history/HistorySection";
import "./settings.css";
import { settingsStrings } from "./strings";

type SectionId = keyof (typeof settingsStrings)["en"]["sections"];

/** Each section takes what it needs. */
interface SectionProps {
  groqKey: GroqKey;
  options: Options;
  termList: TermList;
  dictionaryFiles: DictionaryFiles;
  history: History;
}

/** In the order of the page. */
const sections: {
  id: SectionId;
  Section: ComponentType<SectionProps>;
}[] = [
  { id: "general", Section: GeneralSection },
  { id: "groq-key", Section: GroqKeySection },
  { id: "languages", Section: LanguagesSection },
  { id: "dictionary", Section: DictionarySection },
  { id: "history", Section: HistorySection },
];

let production: GroqKey | undefined;
let productionTerms: TermList | undefined;
let productionFiles: DictionaryFiles | undefined;

/**
 * One for as long as the app lives, with the Windows adapters. It is made with
 * the first settings page, so that the other windows do not read the vault.
 */
function productionGroqKey(): GroqKey {
  return (production ??= createGroqKey({
    vault,
    validateKey: () => core.validateKey(),
  }));
}

/** One for as long as the app lives, as the one above. */
function productionTermList(): TermList {
  return (productionTerms ??= createTermList(core));
}

/** One for as long as the app lives, as the ones above. */
function productionDictionaryFiles(): DictionaryFiles {
  return (productionFiles ??= createDictionaryFiles({
    core,
    saveFile: saveDictionaryFile,
    openFile: openDictionaryFile,
    termList: productionTermList(),
  }));
}

export function Settings({
  groqKey = productionGroqKey(),
  options = appOptions,
  termList = productionTermList(),
  dictionaryFiles = productionDictionaryFiles(),
  history = appHistory,
}: Partial<SectionProps>) {
  const t = useStrings(settingsStrings);
  return (
    <>
      <nav className="shortcuts" aria-label={t.shortcuts}>
        {sections.map(({ id }) => (
          <a key={id} href={`#${id}`}>
            {t.sections[id]}
          </a>
        ))}
      </nav>
      <main className="settings">
        <h1>{t.title}</h1>
        {sections.map(({ id, Section }) => (
          <section key={id} id={id} aria-labelledby={`${id}-title`}>
            <h2 id={`${id}-title`}>{t.sections[id]}</h2>
            <Section
              groqKey={groqKey}
              options={options}
              termList={termList}
              dictionaryFiles={dictionaryFiles}
              history={history}
            />
          </section>
        ))}
      </main>
    </>
  );
}
