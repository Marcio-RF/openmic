import type { ComponentType } from "react";
import { core } from "../core";
import { useStrings } from "../language";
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

/** In the order of the page. */
const sections: {
  id: SectionId;
  Section: ComponentType<{
    groqKey: GroqKey;
    options: Options;
    history: History;
  }>;
}[] = [
  { id: "general", Section: GeneralSection },
  { id: "groq-key", Section: GroqKeySection },
  { id: "languages", Section: LanguagesSection },
  { id: "history", Section: HistorySection },
];

let production: GroqKey | undefined;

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

export function Settings({
  groqKey = productionGroqKey(),
  options = appOptions,
  history = appHistory,
}: {
  groqKey?: GroqKey;
  options?: Options;
  history?: History;
}) {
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
            <Section groqKey={groqKey} options={options} history={history} />
          </section>
        ))}
      </main>
    </>
  );
}
