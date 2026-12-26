import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { type Language, LanguageContext } from "../src/language.tsx";
import { saveKeyFrom } from "../src/settings/groq-key/key.ts";
import {
  type Check,
  KeyStatus,
  type Saved,
} from "../src/settings/groq-key/KeyStatus.tsx";
import { Settings } from "../src/settings/Settings.tsx";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const FAKE_KEY = "not-a-real-key-made-up-for-tests-WXYZ";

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

describe("saving the key", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  test("the field is already empty while the key is being saved", async () => {
    const field = { value: FAKE_KEY };
    invoke.mockImplementation(() => {
      return new Promise((resolve) => {
        setTimeout(() => {
          resolve({ last4: "WXYZ" });
        });
      });
    });

    const saving = saveKeyFrom(field);

    expect(field.value).toBe("");
    expect(await saving).toEqual({ last4: "WXYZ" });
    expect(invoke.mock.calls).toEqual([["save_groq_key", { key: FAKE_KEY }]]);
  });

  test("what cannot be a key is refused and leaves the field empty", async () => {
    const field = { value: "WXYZ" };
    invoke.mockRejectedValue("malformed");

    expect(await saveKeyFrom(field)).toEqual({ error: "malformed" });
    expect(field.value).toBe("");
  });

  test.each<[string, () => Promise<unknown>, Saved]>([
    [
      "the new key",
      () => Promise.resolve({ last4: "WXYZ" }),
      { type: "saved", last4: "WXYZ", check: "not-checked" },
    ],
    ["no key", () => Promise.resolve(null), { type: "none" }],
    [
      "something unreadable",
      () => Promise.reject(new Error("vault")),
      { type: "unreadable" },
    ],
  ])(
    "a save that failed tells that the vault now has %s",
    async (_, read, saved) => {
      const field = { value: FAKE_KEY };
      invoke.mockImplementation((command) =>
        command === "saved_groq_key"
          ? read()
          : Promise.reject(new Error("vault")),
      );

      expect(await saveKeyFrom(field)).toEqual({ error: "vault", saved });
      expect(field.value).toBe("");
    },
  );

  test("an unknown failure does not repeat what it says", async () => {
    invoke.mockRejectedValue(new Error(`bad argument ${FAKE_KEY}`));

    const result = await saveKeyFrom({ value: FAKE_KEY });

    expect(result).toMatchObject({ error: "vault" });
    expect(JSON.stringify(result)).not.toContain(FAKE_KEY);
  });
});

describe("the settings page", () => {
  test("has a shortcut to each section", () => {
    const html = render("pt-BR", <Settings />);
    const shortcuts = [...html.matchAll(/href="#([^"]+)"/g)].map(
      ([, id]) => id,
    );
    const sections = [...html.matchAll(/<section id="([^"]+)"/g)].map(
      ([, id]) => id,
    );
    expect(shortcuts).toEqual(["groq-key"]);
    expect(sections).toEqual(shortcuts);
  });

  test("the key field is masked and has no name, so no form can put it in a URL", () => {
    const field = /<input[^>]*>/.exec(render("en", <Settings />))?.[0];
    expect(field).toContain('type="password"');
    expect(field).not.toContain("name=");
  });

  test("the notice has the text of the spec and the links", () => {
    const html = render("pt-BR", <Settings />);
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
