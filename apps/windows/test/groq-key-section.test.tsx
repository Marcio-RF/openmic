import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { type Language, LanguageContext } from "../src/language.tsx";
import {
  type Check,
  createGroqKey,
  type Saved,
} from "../src/settings/groq-key/key.ts";
import { KeyStatus } from "../src/settings/groq-key/KeyStatus.tsx";
import { createTermList } from "../src/settings/dictionary/term-list.ts";
import { Settings } from "../src/settings/Settings.tsx";

/** With an empty vault and no Groq. */
function settings() {
  const groqKey = createGroqKey({
    vault: {
      read: () => Promise.resolve(null),
      save: () => Promise.reject(new Error("no vault")),
    },
    validateKey: () => Promise.resolve({ type: "missing" }),
  });
  const never = () => Promise.reject(new Error("no core"));
  const termList = createTermList({
    dictionary: () => Promise.resolve([]),
    addTerm: never,
    editTerm: never,
    removeTerm: never,
  });
  return <Settings groqKey={groqKey} termList={termList} />;
}

function render(language: Language, screen: React.ReactNode): string {
  return renderToStaticMarkup(
    <LanguageContext value={language}>{screen}</LanguageContext>,
  );
}

function text(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
}

function status(language: Language, saved: Saved): string {
  return text(render(language, <KeyStatus saved={saved} />));
}

function checked(check: Check): string {
  return status("en", { type: "saved", last4: "WXYZ", check });
}

describe("the state of the key", () => {
  test("a saved key shows only its last 4 characters", () => {
    expect(checked("not-checked")).toContain("WXYZ");
  });

  test("valid, refused and no connection are told apart", () => {
    expect(checked({ type: "valid" })).toContain("The key works");
    expect(checked({ type: "refused" })).toContain("Groq refused the key");
    expect(checked({ type: "no-connection" })).toContain("No connection");
  });

  test("an answer that says nothing about the key is not shown as refused", () => {
    const shown = checked({ type: "unverified", status: 429 });
    expect(shown).toContain("did not confirm the key");
    expect(shown).toContain("429");
    expect(shown).not.toContain("refused");
    expect(checked("failed")).not.toContain("refused");
  });

  test("without a key, it says that there is none", () => {
    expect(status("pt-BR", { type: "none" })).toContain("Nenhuma chave salva");
  });
});

describe("the settings page", () => {
  test("has a shortcut to each section", () => {
    const html = render("pt-BR", settings());
    const shortcuts = [...html.matchAll(/href="#([^"]+)"/g)].map(
      ([, id]) => id,
    );
    const sections = [...html.matchAll(/<section id="([^"]+)"/g)].map(
      ([, id]) => id,
    );
    expect(shortcuts).toEqual([
      "general",
      "groq-key",
      "languages",
      "dictionary",
      "history",
    ]);
    expect(sections).toEqual(shortcuts);
  });

  test("the key field is masked and has no name, so no form can put it in a URL", () => {
    const field = /<input[^>]*>/.exec(render("en", settings()))?.[0];
    expect(field).toContain('type="password"');
    expect(field).not.toContain("name=");
  });

  test("the notice has the text of the spec and the links", () => {
    const html = render("pt-BR", settings());
    expect(text(html)).toContain(
      "Seu áudio e seu texto são enviados à Groq com a sua chave. Por padrão ela não os guarda, mas pode retê-los por até 30 dias para investigar falhas ou abuso. Você pode desativar isso na sua conta.",
    );
    expect(html).toContain('href="https://console.groq.com/keys"');
    expect(html).toContain(
      'href="https://console.groq.com/settings/data-controls"',
    );
    expect(html).not.toContain("checkbox");
  });
});
