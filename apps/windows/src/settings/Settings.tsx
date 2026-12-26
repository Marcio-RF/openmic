import type { ComponentType } from "react";
import { useStrings } from "../language";
import { GroqKeySection } from "./groq-key/GroqKeySection";
import "./settings.css";
import { settingsStrings } from "./strings";

type SectionId = keyof (typeof settingsStrings)["en"]["sections"];

/** In the order of the page. */
const sections: { id: SectionId; Section: ComponentType }[] = [
  { id: "groq-key", Section: GroqKeySection },
];

export function Settings() {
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
        <p>{t.hotkey}</p>
        {sections.map(({ id, Section }) => (
          <section key={id} id={id} aria-labelledby={`${id}-title`}>
            <h2 id={`${id}-title`}>{t.sections[id]}</h2>
            <Section />
          </section>
        ))}
      </main>
    </>
  );
}
